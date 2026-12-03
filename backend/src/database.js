const bcrypt = require('bcryptjs');
const fs = require('node:fs/promises');
const path = require('node:path');

const initialCategories = [
    { name: 'Acordeón Profesional', description: 'Rey Vallenato del Folclor' },
    { name: 'Acordeón Aficionado', description: 'Futuros Maestros del Aire' },
    { name: 'Canción Inédita', description: 'Lírica y poesía vallenata' },
    { name: 'Piquería Vallenata', description: 'Repente y verso improvisado' }
];

async function initializeDatabase(db, config) {
    const schema = await fs.readFile(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    await db.query(schema);

    for (const category of initialCategories) {
        await db.query(
            `INSERT INTO categories (name, name_key, description)
             VALUES ($1, $2, $3)
             ON CONFLICT (name_key) DO NOTHING`,
            [category.name, category.name.toLocaleLowerCase('es'), category.description]
        );
    }

    const passwordHash = await bcrypt.hash(config.ADMIN_PASSWORD, 12);
    await db.query(
        `INSERT INTO administrators (email, password_hash)
         VALUES ($1, $2)
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
        [config.ADMIN_EMAIL, passwordHash]
    );
}

module.exports = { initializeDatabase };
