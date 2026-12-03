const assert = require('node:assert/strict');
const { test } = require('node:test');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { createApp, voterHash } = require('../src/app');
const { loadConfig } = require('../src/config');

const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/festival_test',
    JWT_SECRET: 'test-jwt-secret-that-is-at-least-32-chars',
    VOTER_ID_HMAC_SECRET: 'test-hmac-secret-that-is-at-least-32-characters',
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_PASSWORD: 'test-password-123',
    CORS_ORIGINS: 'http://localhost:5500'
});

function createTestApp(query) {
    return createApp({
        config,
        db: {
            query,
            connect: async () => ({
                query,
                release() {}
            })
        }
    });
}

function createAdminToken() {
    return jwt.sign({}, config.JWT_SECRET, {
        subject: '84c674a1-2be2-494d-a181-96c3996e40b4',
        issuer: 'festival-voting-api',
        audience: 'festival-admin',
        expiresIn: '1h'
    });
}

test('requires a valid administrator token for management endpoints', async () => {
    const app = createTestApp(async () => {
        throw new Error('Database should not be queried for unauthorized requests.');
    });
    const response = await request(app).get('/api/admin/categories');
    assert.equal(response.status, 401);
});

test('rejects invalid vote documents before querying the database', async () => {
    const app = createTestApp(async () => {
        throw new Error('Database should not be queried for invalid input.');
    });
    const response = await request(app).post('/api/votes').send({
        document: '12345',
        participantId: '23b1e2a2-4179-48e1-a35d-1d92c53db13c'
    });
    assert.equal(response.status, 400);
});

test('hashes voter identity with a secret key instead of storing the document', () => {
    const hash = voterHash('1065123456', config.VOTER_ID_HMAC_SECRET);
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.notEqual(hash, '1065123456');
    assert.notEqual(hash, voterHash('1065123456', 'a-different-secret-key'));
});

test('rejects wildcard and malformed CORS origins', () => {
    assert.throws(() => loadConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://localhost/festival_test',
        JWT_SECRET: 'test-jwt-secret-that-is-at-least-32-chars',
        VOTER_ID_HMAC_SECRET: 'test-hmac-secret-that-is-at-least-32-characters',
        ADMIN_EMAIL: 'admin@example.com',
        ADMIN_PASSWORD: 'test-password-123',
        CORS_ORIGINS: '*'
    }), /Origen CORS inválido/);
});

test('registers a participant under the selected category', async () => {
    const categoryId = '13b1e2a2-4179-48e1-a35d-1d92c53db13c';
    const app = createTestApp(async (sql, params) => {
        assert.match(sql, /INSERT INTO participants \(category_id, name, name_key\)/);
        assert.deepEqual(params, [categoryId, 'Competidor Uno', 'competidor uno']);
        return {
            rows: [{
                id: '23b1e2a2-4179-48e1-a35d-1d92c53db13c',
                categoryId,
                name: 'Competidor Uno'
            }]
        };
    });
    const response = await request(app)
        .post(`/api/admin/categories/${categoryId}/participants`)
        .set('Authorization', `Bearer ${createAdminToken()}`)
        .send({ name: ' Competidor Uno ' });

    assert.equal(response.status, 201);
    assert.equal(response.body.categoryId, categoryId);
});

test('prevents deleting categories with participants or votes', async () => {
    const app = createTestApp(async () => {
        throw Object.assign(new Error('Foreign key constraint.'), { code: '23503' });
    });
    const response = await request(app)
        .delete('/api/admin/categories/13b1e2a2-4179-48e1-a35d-1d92c53db13c')
        .set('Authorization', `Bearer ${createAdminToken()}`);

    assert.equal(response.status, 409);
});

test('logs in an administrator and returns an expiring bearer token', async () => {
    const passwordHash = await bcrypt.hash(config.ADMIN_PASSWORD, 4);
    const app = createTestApp(async (sql, params) => {
        assert.match(sql, /FROM administrators WHERE email/);
        assert.deepEqual(params, [config.ADMIN_EMAIL]);
        return { rows: [{ id: '84c674a1-2be2-494d-a181-96c3996e40b4', password_hash: passwordHash }] };
    });

    const response = await request(app).post('/api/auth/login').send({
        email: config.ADMIN_EMAIL,
        password: config.ADMIN_PASSWORD
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.tokenType, 'Bearer');
    const payload = jwt.verify(response.body.token, config.JWT_SECRET, {
        issuer: 'festival-voting-api',
        audience: 'festival-admin'
    });
    assert.equal(payload.sub, '84c674a1-2be2-494d-a181-96c3996e40b4');
    assert.ok(payload.exp > payload.iat);
});

test('rejects a second vote for the same category', async () => {
    const calls = [];
    const query = async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT category_id FROM participants')) {
            return { rows: [{ category_id: '13b1e2a2-4179-48e1-a35d-1d92c53db13c' }] };
        }
        if (sql.includes('INSERT INTO votes')) {
            return { rowCount: 0, rows: [] };
        }
        return { rows: [] };
    };
    const app = createTestApp(query);
    const response = await request(app).post('/api/votes').send({
        document: '1065123456',
        participantId: '23b1e2a2-4179-48e1-a35d-1d92c53db13c'
    });

    assert.equal(response.status, 409);
    assert.equal(calls.some(call => call.params?.includes('1065123456')), false);
    assert.equal(calls.some(call => call.sql === 'ROLLBACK'), true);
});

test('stores a valid vote using the participant category and commits it', async () => {
    const calls = [];
    const categoryId = '13b1e2a2-4179-48e1-a35d-1d92c53db13c';
    const participantId = '23b1e2a2-4179-48e1-a35d-1d92c53db13c';
    const query = async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT category_id FROM participants')) {
            return { rows: [{ category_id: categoryId }] };
        }
        if (sql.includes('INSERT INTO votes')) {
            return { rowCount: 1, rows: [{ id: '84c674a1-2be2-494d-a181-96c3996e40b4' }] };
        }
        return { rows: [] };
    };
    const app = createTestApp(query);
    const response = await request(app).post('/api/votes').send({
        document: '1065123456',
        participantId
    });

    assert.equal(response.status, 201);
    const insert = calls.find(call => call.sql.includes('INSERT INTO votes'));
    assert.deepEqual(insert.params.slice(0, 2), [categoryId, participantId]);
    assert.equal(insert.params[2], voterHash('1065123456', config.VOTER_ID_HMAC_SECRET));
    assert.equal(calls.some(call => call.sql === 'COMMIT'), true);
});
