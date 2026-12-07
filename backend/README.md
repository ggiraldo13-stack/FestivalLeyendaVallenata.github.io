# Backend de votación

API Node.js y PostgreSQL para categorías, participantes, jueces y votos. El sitio estático de GitHub Pages consume esta API; no se deben incluir contraseñas ni claves privadas en el frontend.

## Requisitos

- Node.js 20 o superior
- PostgreSQL 14 o superior

## Ejecución local

1. Crea una base de datos PostgreSQL llamada `festival_vallenato`.
2. Copia `.env.example` a `.env` y establece `DATABASE_URL`, `ADMIN_EMAIL` y `ADMIN_PASSWORD`. Si ejecutas `neon deploy` desde la raíz del repositorio, la API carga primero las variables de `../.env.local` y usa `backend/.env` como respaldo local.
3. Genera secretos independientes de al menos 32 caracteres para `JWT_SECRET` y `VOTER_ID_HMAC_SECRET`. No los publiques ni los reutilices.
4. Instala y ejecuta:

   ```sh
   npm install
   npm start
   ```

Al iniciar, la API crea las tablas, las cuatro categorías iniciales y la cuenta de administrador configurada. Reiniciar el servicio con la misma cuenta actualiza su contraseña desde la variable `ADMIN_PASSWORD`.

La API escucha en `http://localhost:3000`. Para probar el sitio, sírvelo desde `http://localhost:5500` y configura la etiqueta `meta[name="festival-api-url"]` de `index.html` con `http://localhost:3000/api`. No abras `index.html` directamente como archivo: el navegador restringe las solicitudes `file://`.

## API

- `GET /api/health`: estado de la API y conexión a la base de datos.
- `GET /api/voting/categories`: categorías y participantes disponibles para votar.
- `POST /api/votes`: registra un voto; el documento se recibe solo para calcular un HMAC y no se almacena en claro.
- `POST /api/auth/login`: devuelve un token de administrador con vigencia de ocho horas.
- `/api/admin/categories`, `/api/admin/categories/:id/participants` y `/api/admin/judges`: operaciones administrativas protegidas con `Authorization: Bearer <token>`.

Un documento puede votar una sola vez por categoría. Los votos y participantes asociados impiden borrar una categoría; los votos también impiden borrar al participante elegido. Mantén `VOTER_ID_HMAC_SECRET` estable: cambiarlo invalida la comparación con los votos anteriores y permitiría registrar otro voto con el mismo documento.

## Despliegue

Despliega `backend/` en un servicio Node.js y conecta una instancia PostgreSQL persistente. Configura las variables de `.env.example` en el panel seguro del proveedor, establece `NODE_ENV=production`, `DATABASE_SSL=true`, `TRUST_PROXY=true` si el proveedor está detrás de un proxy y agrega el origen HTTPS exacto del sitio en `CORS_ORIGINS`. Actualiza `meta[name="festival-api-url"]` en el sitio con la URL HTTPS de la API y vuelve a publicar GitHub Pages.

La autenticación protege las operaciones administrativas, pero la verificación del documento es solo formato más control de unicidad; no consulta fuentes oficiales de identidad. Para una votación oficial, integra validación de identidad y controles antifraude aprobados por la organización.

## Pruebas

```sh
npm test
```
