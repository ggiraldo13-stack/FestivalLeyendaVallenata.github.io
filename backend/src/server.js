const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const { Pool } = require('pg');
const { createApp } = require('./app');
const { loadConfig } = require('./config');
const { initializeDatabase } = require('./database');

async function start() {
    const config = loadConfig();
    const db = new Pool({
        connectionString: config.DATABASE_URL,
        ssl: config.DATABASE_SSL ? { rejectUnauthorized: true } : false
    });

    try {
        await initializeDatabase(db, config);
        const app = createApp({ db, config });
        const server = app.listen(config.PORT, () => {
            console.log(`API de votación disponible en el puerto ${config.PORT}.`);
        });

        const shutdown = () => {
            server.close(async () => {
                await db.end();
                process.exit(0);
            });
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
    } catch (error) {
        await db.end();
        throw error;
    }
}

start().catch(error => {
    console.error('No se pudo iniciar la API de votación:', error.message);
    process.exitCode = 1;
});
