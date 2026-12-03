const { createHmac } = require('node:crypto');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
const { ZodError } = require('zod');
const {
    categorySchema,
    judgeSchema,
    loginSchema,
    participantSchema,
    uuidSchema,
    voteSchema
} = require('./validation');

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function voterHash(document, secret) {
    return createHmac('sha256', secret).update(document).digest('hex');
}

function validateUuid(value, label) {
    const result = uuidSchema.safeParse(value);
    if (!result.success) {
        throw new HttpError(400, `${label} inválido.`);
    }
    return result.data;
}

function createApp({ db, config }) {
    const app = express();
    const allowedOrigins = new Set(config.CORS_ORIGINS);

    app.disable('x-powered-by');
    app.set('trust proxy', config.TRUST_PROXY ? 1 : false);
    app.use(helmet());
    app.use(cors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.has(origin)) {
                callback(null, true);
                return;
            }
            callback(new HttpError(403, 'Origen no autorizado.'));
        },
        methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization']
    }));
    app.use(express.json({ limit: '16kb' }));

    const loginLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: 'Demasiados intentos. Inténtalo nuevamente más tarde.' }
    });
    const voteLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 30,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: 'Se alcanzó el límite temporal de solicitudes de votación.' }
    });
    const invalidAdminPasswordHash = bcrypt.hashSync('nonexistent-administrator-account', 12);

    function requireAdmin(request, response, next) {
        const authorization = request.get('authorization') || '';
        const match = authorization.match(/^Bearer\s+(.+)$/i);
        if (!match) {
            next(new HttpError(401, 'Debes iniciar sesión como administrador.'));
            return;
        }

        try {
            const payload = jwt.verify(match[1], config.JWT_SECRET, {
                algorithms: ['HS256'],
                issuer: 'festival-voting-api',
                audience: 'festival-admin'
            });
            if (!payload || typeof payload.sub !== 'string') {
                throw new HttpError(401, 'Sesión administrativa inválida.');
            }
            request.adminId = payload.sub;
            next();
        } catch {
            next(new HttpError(401, 'La sesión expiró o no es válida. Inicia sesión nuevamente.'));
        }
    }

    app.get('/api/health', async (request, response) => {
        await db.query('SELECT 1');
        response.json({ status: 'ok' });
    });

    app.post('/api/auth/login', loginLimiter, async (request, response) => {
        const credentials = loginSchema.parse(request.body);
        const result = await db.query(
            'SELECT id, password_hash FROM administrators WHERE email = $1',
            [credentials.email]
        );
        const admin = result.rows[0];
        const passwordMatches = await bcrypt.compare(
            credentials.password,
            admin ? admin.password_hash : invalidAdminPasswordHash
        );
        if (!admin || !passwordMatches) {
            throw new HttpError(401, 'Correo o contraseña incorrectos.');
        }

        const token = jwt.sign({}, config.JWT_SECRET, {
            algorithm: 'HS256',
            subject: admin.id,
            issuer: 'festival-voting-api',
            audience: 'festival-admin',
            expiresIn: '8h'
        });
        response.set('Cache-Control', 'no-store');
        response.json({ token, tokenType: 'Bearer', expiresIn: 28800 });
    });

    const readCategories = `
        SELECT c.id, c.name, c.description,
               COALESCE(
                   json_agg(json_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
                       FILTER (WHERE p.id IS NOT NULL),
                   '[]'::json
               ) AS participants
        FROM categories c
        LEFT JOIN participants p ON p.category_id = c.id
        GROUP BY c.id
        ORDER BY c.name`;

    app.get('/api/voting/categories', async (request, response) => {
        const result = await db.query(readCategories);
        response.json(result.rows);
    });

    app.post('/api/votes', voteLimiter, async (request, response) => {
        const vote = voteSchema.parse(request.body);
        const hash = voterHash(vote.document, config.VOTER_ID_HMAC_SECRET);
        const client = await db.connect();
        let transactionStarted = false;

        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const participantResult = await client.query(
                'SELECT category_id FROM participants WHERE id = $1 FOR KEY SHARE',
                [vote.participantId]
            );
            const participant = participantResult.rows[0];
            if (!participant) {
                throw new HttpError(404, 'El participante seleccionado no está disponible.');
            }

            const inserted = await client.query(
                `INSERT INTO votes (category_id, participant_id, voter_hash)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (category_id, voter_hash) DO NOTHING
                 RETURNING id`,
                [participant.category_id, vote.participantId, hash]
            );
            if (inserted.rowCount === 0) {
                throw new HttpError(409, 'Ya registraste un voto para esta categoría.');
            }

            await client.query('COMMIT');
            transactionStarted = false;
            response.status(201).json({ message: 'Voto registrado correctamente.' });
        } catch (error) {
            if (transactionStarted) {
                await client.query('ROLLBACK');
            }
            throw error;
        } finally {
            client.release();
        }
    });

    app.use('/api/admin', (request, response, next) => {
        response.set('Cache-Control', 'no-store');
        next();
    }, requireAdmin);

    app.get('/api/admin/categories', async (request, response) => {
        const result = await db.query(readCategories);
        response.json(result.rows);
    });

    app.post('/api/admin/categories', async (request, response) => {
        const category = categorySchema.parse(request.body);
        const result = await db.query(
            `INSERT INTO categories (name, name_key, description)
             VALUES ($1, $2, $3)
             RETURNING id, name, description`,
            [category.name, category.name.toLocaleLowerCase('es'), category.description]
        );
        response.status(201).json({ ...result.rows[0], participants: [] });
    });

    app.delete('/api/admin/categories/:categoryId', async (request, response) => {
        const categoryId = validateUuid(request.params.categoryId, 'Categoría');
        const result = await db.query(
            'DELETE FROM categories WHERE id = $1 RETURNING id',
            [categoryId]
        );
        if (result.rowCount === 0) {
            throw new HttpError(404, 'La categoría no existe.');
        }
        response.status(204).end();
    });

    app.post('/api/admin/categories/:categoryId/participants', async (request, response) => {
        const categoryId = validateUuid(request.params.categoryId, 'Categoría');
        const participant = participantSchema.parse(request.body);
        const result = await db.query(
            `INSERT INTO participants (category_id, name, name_key)
             VALUES ($1, $2, $3)
             RETURNING id, category_id AS "categoryId", name`,
            [categoryId, participant.name, participant.name.toLocaleLowerCase('es')]
        );
        response.status(201).json(result.rows[0]);
    });

    app.delete('/api/admin/participants/:participantId', async (request, response) => {
        const participantId = validateUuid(request.params.participantId, 'Participante');
        const result = await db.query(
            'DELETE FROM participants WHERE id = $1 RETURNING id',
            [participantId]
        );
        if (result.rowCount === 0) {
            throw new HttpError(404, 'El participante no existe.');
        }
        response.status(204).end();
    });

    app.get('/api/admin/judges', async (request, response) => {
        const result = await db.query(
            'SELECT id, name, specialty FROM judges ORDER BY name'
        );
        response.json(result.rows);
    });

    app.post('/api/admin/judges', async (request, response) => {
        const judge = judgeSchema.parse(request.body);
        const result = await db.query(
            `INSERT INTO judges (name, specialty)
             VALUES ($1, $2)
             RETURNING id, name, specialty`,
            [judge.name, judge.specialty]
        );
        response.status(201).json(result.rows[0]);
    });

    app.delete('/api/admin/judges/:judgeId', async (request, response) => {
        const judgeId = validateUuid(request.params.judgeId, 'Juez');
        const result = await db.query(
            'DELETE FROM judges WHERE id = $1 RETURNING id',
            [judgeId]
        );
        if (result.rowCount === 0) {
            throw new HttpError(404, 'El juez no existe.');
        }
        response.status(204).end();
    });

    app.use((error, request, response, next) => {
        if (response.headersSent) {
            next(error);
            return;
        }

        if (error instanceof ZodError) {
            response.status(400).json({ error: 'Los datos enviados no son válidos.' });
            return;
        }
        if (error.code === '23505') {
            response.status(409).json({ error: 'Ya existe un registro con esos datos.' });
            return;
        }
        if (error.code === '23503') {
            response.status(409).json({ error: 'No se puede eliminar el registro porque tiene información asociada.' });
            return;
        }

        const status = Number.isInteger(error.status) ? error.status : 500;
        if (status >= 500) {
            console.error('Error en la API de votación:', error);
        }
        response.status(status).json({
            error: status >= 500 ? 'Ocurrió un error interno. Inténtalo nuevamente.' : error.message
        });
    });

    return app;
}

module.exports = { createApp, voterHash };
