const API_BASE_URL = document.querySelector('meta[name="festival-api-url"]').content.trim().replace(/\/$/, '');
let adminToken = '';
let adminData = { categories: [], judges: [] };

async function apiRequest(path, options = {}) {
    if (!API_BASE_URL) {
        throw new Error('El backend no está configurado. Define meta[name="festival-api-url"] con la URL de la API.');
    }

    const headers = {};
    if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }
    if (adminToken) {
        headers.Authorization = `Bearer ${adminToken}`;
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
        method: options.method || 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    const payload = response.status === 204 ? null : await response.json();
    if (!response.ok) {
        const error = new Error(payload?.error || `La solicitud falló (${response.status}).`);
        error.status = response.status;
        if (response.status === 401 && adminToken && path.startsWith('/admin/')) {
            adminToken = '';
            document.getElementById('admin-forms').classList.add('hidden');
            document.getElementById('admin-login-form').classList.remove('hidden');
        }
        throw error;
    }
    return payload;
}

function setAdminStatus(message, isError = false) {
    const status = document.getElementById('admin-status');
    status.textContent = message;
    status.className = `mt-3 text-sm font-semibold ${isError ? 'text-red-700' : 'text-slate-600'}`;
}

function addAdminListItem(container, title, detail, id, type) {
    const item = document.createElement('li');
    item.className = 'flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm';

    const text = document.createElement('span');
    text.className = 'min-w-0';
    const name = document.createElement('strong');
    name.className = 'block break-words text-slate-800';
    name.textContent = title;
    text.appendChild(name);
    if (detail) {
        const description = document.createElement('span');
        description.className = 'mt-0.5 block break-words text-xs text-slate-500';
        description.textContent = detail;
        text.appendChild(description);
    }

    item.appendChild(text);
    if (id && type) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.adminDelete = type;
        remove.dataset.recordId = id;
        remove.className = 'shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-red-700 transition hover:bg-red-100';
        remove.setAttribute('aria-label', `Eliminar ${title}`);
        remove.textContent = 'Eliminar';
        item.appendChild(remove);
    }
    container.appendChild(item);
}

function renderAdminData() {
    const categoryList = document.getElementById('category-list');
    const participantList = document.getElementById('participant-list');
    const judgeList = document.getElementById('judge-list');
    const categorySelect = document.getElementById('participant-category');
    const participantSubmit = document.getElementById('participant-submit');

    categoryList.replaceChildren();
    participantList.replaceChildren();
    judgeList.replaceChildren();
    categorySelect.replaceChildren();

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Selecciona una categoría';
    placeholder.disabled = true;
    placeholder.selected = true;
    categorySelect.appendChild(placeholder);

    if (adminData.categories.length === 0) {
        addAdminListItem(categoryList, 'Aún no hay categorías', 'Registra una para habilitar participantes.', '', '');
    } else {
        adminData.categories.forEach(category => {
            const participants = Array.isArray(category.participants) ? category.participants : [];
            addAdminListItem(categoryList, category.name, `${category.description || 'Sin descripción'} · ${participants.length} participante(s)`, category.id, 'category');
            const option = document.createElement('option');
            option.value = category.id;
            option.textContent = category.name;
            categorySelect.appendChild(option);
            participants.forEach(participant => {
                addAdminListItem(participantList, participant.name, category.name, participant.id, 'participant');
            });
        });
    }

    if (adminData.categories.every(category => !category.participants?.length)) {
        addAdminListItem(participantList, 'Aún no hay participantes', '', '', '');
    }

    if (adminData.judges.length === 0) {
        addAdminListItem(judgeList, 'Aún no hay jueces', '', '', '');
    } else {
        adminData.judges.forEach(judge => {
            addAdminListItem(judgeList, judge.name, judge.specialty || 'Sin especialidad registrada', judge.id, 'judge');
        });
    }

    participantSubmit.disabled = adminData.categories.length === 0;
    participantSubmit.classList.toggle('opacity-50', participantSubmit.disabled);
    participantSubmit.classList.toggle('cursor-not-allowed', participantSubmit.disabled);
}

async function refreshAdminData() {
    const [categories, judges] = await Promise.all([
        apiRequest('/admin/categories'),
        apiRequest('/admin/judges')
    ]);
    adminData = { categories, judges };
    renderAdminData();
}

document.getElementById('admin-login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setAdminStatus('Validando acceso...');
    try {
        const result = await apiRequest('/auth/login', {
            method: 'POST',
            body: { email: formData.get('email'), password: formData.get('password') }
        });
        adminToken = result.token;
        form.classList.add('hidden');
        document.getElementById('admin-forms').classList.remove('hidden');
        form.reset();
        await refreshAdminData();
        setAdminStatus('Sesión iniciada. Los cambios se guardan en el servidor.');
    } catch (error) {
        setAdminStatus(error.message, true);
    }
});

document.getElementById('admin-logout').addEventListener('click', () => {
    adminToken = '';
    adminData = { categories: [], judges: [] };
    document.getElementById('admin-forms').classList.add('hidden');
    document.getElementById('admin-login-form').classList.remove('hidden');
    document.getElementById('admin-login-form').reset();
    setAdminStatus('Sesión cerrada.');
});

document.getElementById('category-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const name = formData.get('name').trim();
    try {
        await apiRequest('/admin/categories', {
            method: 'POST',
            body: { name, description: formData.get('description').trim() }
        });
        form.reset();
        await refreshAdminData();
        setAdminStatus(`Categoría "${name}" registrada.`);
    } catch (error) {
        setAdminStatus(error.message, true);
    }
});

document.getElementById('participant-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const name = formData.get('name').trim();
    const categoryId = formData.get('categoryId');
    try {
        await apiRequest(`/admin/categories/${encodeURIComponent(categoryId)}/participants`, {
            method: 'POST',
            body: { name }
        });
        form.reset();
        await refreshAdminData();
        setAdminStatus(`Participante "${name}" registrado en su categoría.`);
    } catch (error) {
        setAdminStatus(error.message, true);
    }
});

document.getElementById('judge-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const name = formData.get('name').trim();
    try {
        await apiRequest('/admin/judges', {
            method: 'POST',
            body: { name, specialty: formData.get('specialty').trim() }
        });
        form.reset();
        await refreshAdminData();
        setAdminStatus(`Juez "${name}" registrado.`);
    } catch (error) {
        setAdminStatus(error.message, true);
    }
});

document.querySelector('main section').addEventListener('click', async event => {
    const button = event.target.closest('button[data-admin-delete]');
    if (!button) return;

    const { adminDelete: type, recordId } = button.dataset;
    const paths = {
        category: `/admin/categories/${encodeURIComponent(recordId)}`,
        participant: `/admin/participants/${encodeURIComponent(recordId)}`,
        judge: `/admin/judges/${encodeURIComponent(recordId)}`
    };
    if (!paths[type]) return;

    try {
        await apiRequest(paths[type], { method: 'DELETE' });
        await refreshAdminData();
        setAdminStatus('Registro eliminado.');
    } catch (error) {
        setAdminStatus(error.message, true);
    }
});
