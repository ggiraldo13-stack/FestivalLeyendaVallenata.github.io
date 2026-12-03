const { z } = require('zod');

const configSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().url().refine(value => {
        try {
            return ['postgres:', 'postgresql:'].includes(new URL(value).protocol);
        } catch {
            return false;
        }
    }),
    DATABASE_SSL: z.enum(['true', 'false']).default('false'),
    JWT_SECRET: z.string().min(32),
    VOTER_ID_HMAC_SECRET: z.string().min(32),
    ADMIN_EMAIL: z.string().email().transform(value => value.trim().toLowerCase()),
    ADMIN_PASSWORD: z.string().min(12),
    CORS_ORIGINS: z.string().default('http://localhost:5500,http://127.0.0.1:5500'),
    TRUST_PROXY: z.enum(['true', 'false']).default('false')
});

function loadConfig(environment = process.env) {
    const parsed = configSchema.safeParse(environment);
    if (!parsed.success) {
        const details = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ');
        throw new Error(`Configuración del backend inválida: ${details}`);
    }

    const corsOrigins = parsed.data.CORS_ORIGINS.split(',').map(origin => origin.trim()).filter(Boolean);
    for (const origin of corsOrigins) {
        let parsedOrigin;
        try {
            parsedOrigin = new URL(origin);
        } catch {
            throw new Error(`Origen CORS inválido: ${origin}`);
        }
        if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== origin) {
            throw new Error(`Origen CORS inválido: ${origin}`);
        }
    }

    return {
        ...parsed.data,
        DATABASE_SSL: parsed.data.DATABASE_SSL === 'true',
        TRUST_PROXY: parsed.data.TRUST_PROXY === 'true',
        CORS_ORIGINS: corsOrigins
    };
}

module.exports = { loadConfig };
