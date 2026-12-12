const API_ROOT = '/api/v1';
const ROLE_NAMES = {
  admin: 'Главный администратор',
  master: 'Исполнитель',
  tenant: 'Администратор магазина',
};
const STATUS_NAMES = {
  new: 'Новая',
  in_progress: 'В работе',
  done: 'Завершена',
};
const EVENT_NAMES = {
  'request.created': 'Заявка создана',
  'request.assigned': 'Заявка назначена',
  'request.photos_added': 'Добавлены фотографии',
  'request.completed': 'Заявка завершена',
  'request.reopened': 'Заявка возвращена в работу',
};
const NAV_ITEMS = {
  admin: [
    { id: 'dashboard', label: 'Обзор', icon: '▦' },
    { id: 'requests', label: 'Заявки', icon: '◷' },
    { id: 'references', label: 'Магазины и категории', icon: '◫' },
    { id: 'settings', label: 'Настройки', icon: '⚙' },
    { id: 'account', label: 'Профиль', icon: '⚙' },
  ],
  tenant: [
    { id: 'tenant-new', label: 'Новая заявка', icon: '+' },
    { id: 'tenant-history', label: 'История', icon: '◷' },
  ],
  master: [
    { id: 'master-available', label: 'Доступные', icon: '◷' },
    { id: 'master-current', label: 'Текущие', icon: '↗' },
    { id: 'master-history', label: 'История', icon: '✓' },
  ],
};
let refreshInProgress;

function readStoredSession() {
  try {
    const stored = sessionStorage.getItem('maxops-web-session');
    return stored ? JSON.parse(stored) : null;
  } catch {
    sessionStorage.removeItem('maxops-web-session');
    return null;
  }
}

const state = {
  apiUrl: '',
  canChangeApi: null,
  apiSettingsOpen: false,
  connection: 'unknown',
  session: readStoredSession(),
  tab: 'dashboard',
  message: null,
  error: null,
  dashboard: null,
  tenants: [],
  categories: [],
  includeInactive: false,
  requests: [],
  requestCursor: null,
  requestNextCursor: null,
  requestFilters: {},
  selectedRequest: null,
  pendingRequest: null,
  requestPhotoFiles: [],
  requestPhotoPreviewUrls: [],
  completionPhotoFiles: [],
  completionPhotoPreviewUrls: [],
  photoModalUrl: null,
  photoModalName: '',
  photoThumbnails: {},
  photoThumbnailErrors: {},
  photoThumbnailGeneration: 0,
  photoRetentionDays: 7,
  busy: false,
};

const root = document.querySelector('#app');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

function displayDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function displaySize(value) {
  if (!Number.isFinite(value)) return '—';
  return value < 1024 * 1024
    ? `${Math.max(1, Math.round(value / 1024))} КБ`
    : `${(value / 1024 / 1024).toFixed(1)} МБ`;
}

function makeUuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function setMessage(text, kind = 'success') {
  state.message = { text, kind };
  state.error = null;
}

function setError(error) {
  const details = error?.details?.length
    ? `\n${error.details.map((item) => `${item.field}: ${item.message}`).join('\n')}`
    : '';
  state.error = `${error?.message || 'Неизвестная ошибка'}${details}`;
  state.message = null;
}

function errorText(error) {
  if (error?.name === 'TypeError' && error.message === 'Failed to fetch') {
    return 'Не удалось подключиться. Проверьте адрес backend и доступность сервера.';
  }
  return error?.message || 'Неизвестная ошибка';
}

async function api(path, options = {}) {
  const send = (accessToken, requestBody = options.body) => {
    const headers = { Accept: 'application/json', ...options.headers };
    let body = requestBody;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return fetch(`${API_ROOT}${path}`, {
      method: options.method || 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(options.timeout || 120_000),
    });
  };
  let response = await send(
    options.authenticated === false ? null : state.session?.accessToken,
  );
  if (
    response.status === 401
    && options.authenticated !== false
    && path !== '/auth/refresh'
    && state.session?.refreshToken
  ) {
    if (!refreshInProgress) {
      refreshInProgress = (async () => {
        const refreshed = await fetch(`${API_ROOT}/auth/refresh`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: state.session.refreshToken }),
          signal: AbortSignal.timeout(15_000),
        });
        const refreshedSession = await refreshed.json().catch(() => null);
        if (!refreshed.ok || !refreshedSession?.accessToken) {
          state.session = null;
          sessionStorage.removeItem('maxops-web-session');
          throw new Error('Сессия истекла. Войдите снова.');
        }
        state.session = refreshedSession;
        sessionStorage.setItem('maxops-web-session', JSON.stringify(refreshedSession));
        return refreshedSession;
      })().finally(() => {
        refreshInProgress = null;
      });
    }
    const refreshedSession = await refreshInProgress;
    const retryBody = path === '/auth/logout' && options.body
      ? { ...options.body, refreshToken: refreshedSession.refreshToken }
      : options.body;
    response = await send(refreshedSession.accessToken, retryBody);
  }
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      payload?.error?.message
        || (typeof payload?.error === 'string' ? payload.error : null)
        || payload?.detail
        || `Ошибка сервера (${response.status})`,
    );
    error.status = response.status;
    error.code = payload?.error?.code;
    error.details = payload?.error?.details;
    throw error;
  }
  if (payload === null) throw new Error('Сервер вернул некорректный JSON');
  return payload;
}

function currentUser() {
  return state.session?.user || null;
}

function hasRole(...roles) {
  return roles.includes(currentUser()?.role);
}

function roleName(role) {
  return ROLE_NAMES[role] || role || 'Не авторизован';
}

function requestStatus(status) {
  return `<span class="status status-${escapeHtml(status)}">${escapeHtml(STATUS_NAMES[status] || status)}</span>`;
}

function navButtons() {
  const items = NAV_ITEMS[currentUser()?.role] || [];
  return items.map((item) => `
    <button class="nav-button ${state.tab === item.id ? 'active' : ''}" type="button" data-tab="${item.id}">
      <span class="nav-icon" aria-hidden="true">${item.icon}</span><span>${item.label}</span>
    </button>
  `).join('');
}

function messageBlock() {
  if (state.error) {
    return `<div class="message error" role="alert"><span>${escapeHtml(state.error).replace(/\n/g, '<br>')}</span><button class="message-close" type="button" data-action="clear-message" aria-label="Закрыть">×</button></div>`;
  }
  if (state.message) {
    return `<div class="message ${state.message.kind === 'info' ? 'info' : ''}" role="status"><span>${escapeHtml(state.message.text)}</span><button class="message-close" type="button" data-action="clear-message" aria-label="Закрыть">×</button></div>`;
  }
  return '';
}

function shellTitle() {
  const active = (NAV_ITEMS[currentUser()?.role] || []).find((item) => item.id === state.tab);
  return active?.label || 'Обзор';
}

function render() {
  const user = currentUser();
  const accountLabel = user ? user.displayName : 'Не выполнен вход';
  const avatar = user ? user.displayName.slice(0, 1).toUpperCase() : '?';

  root.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark">МО</div>
          <div><div class="brand-name">Максимум Операции</div><div class="brand-caption">Заявки на обслуживание</div></div>
        </div>
        <div class="nav-label">Рабочее пространство</div>
        <nav class="nav-list" aria-label="Основная навигация">${navButtons()}</nav>
        <div class="sidebar-foot">
          Сервис управления заявками<br>
          <strong>Максимум Операции</strong>
        </div>
      </aside>
      <section class="workspace">
        <header class="topbar">
          <div class="page-heading"><h1>${escapeHtml(shellTitle())}</h1><p>Заявки на обслуживание</p></div>
          <div class="topbar-right">
            <div class="service-status"><span class="connection-dot ${state.connection === 'online' ? 'online' : state.connection === 'offline' ? 'offline' : ''}" aria-hidden="true"></span>${state.connection === 'online' ? 'Сервис доступен' : state.connection === 'offline' ? 'Нет соединения' : 'Подключение…'}</div>
            ${user?.role !== 'master' ? '<button class="button secondary small" type="button" data-action="open-api-settings">Настроить API</button>' : ''}
            ${user && user.role !== 'admin' ? '<button class="button secondary small" type="button" data-action="logout">Выйти</button>' : ''}
            <div class="account-chip" title="${escapeHtml(roleName(user?.role))}">
              <span class="account-avatar">${escapeHtml(avatar)}</span>
              <span class="account-name">${escapeHtml(accountLabel)}</span>
            </div>
          </div>
        </header>
        <nav class="mobile-nav" aria-label="Основная навигация">${navButtons()}</nav>
        <main class="main">
          <div class="message-stack">${messageBlock()}</div>
          ${user ? renderView() : renderLogin()}
          <div class="footer-note">Рабочий сервис заявок · Максимум Операции</div>
        </main>
      </section>
    </div>
    ${renderPhotoModal()}
    ${renderApiSettingsModal()}
  `;
}

function renderPhotoModal() {
  if (!state.photoModalUrl) return '';
  return `
    <div class="photo-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(state.photoModalName)}">
      <button class="photo-modal-close" type="button" data-action="close-photo" aria-label="Закрыть">×</button>
      <img src="${escapeHtml(state.photoModalUrl)}" alt="${escapeHtml(state.photoModalName)}">
    </div>
  `;
}

function renderApiSettingsModal() {
  if (!state.apiSettingsOpen) return '';
  const canChange = state.canChangeApi !== false;
  return `
    <div class="api-config-modal" role="dialog" aria-modal="true" aria-labelledby="api-config-title">
      <section class="card api-config-card">
        <div class="card-title">
          <div><h2 id="api-config-title">Подключение к API</h2><p>Адрес применяется ко всему веб-приложению.</p></div>
          <button class="button secondary small" type="button" data-action="close-api-settings" aria-label="Закрыть">×</button>
        </div>
        <form id="server-form" class="form-stack">
          <div class="field">
            <label for="api-url">Адрес backend</label>
            <input id="api-url" name="apiUrl" type="url" required value="${escapeHtml(state.apiUrl)}" placeholder="http://192.168.1.10:8000" ${canChange ? '' : 'disabled'}>
            <span class="form-note">Укажите адрес и порт, без пути /api/v1. Например: http://192.168.1.10:8000</span>
          </div>
          ${canChange
            ? '<div class="notice info">После сохранения соединение проверится автоматически. При смене API потребуется войти заново.</div>'
            : '<div class="notice info">Менять адрес можно только на компьютере, где запущен веб-сервер. Откройте приложение на нём через http://127.0.0.1:&lt;порт&gt;.</div>'}
          <div class="form-actions">
            <button class="button" type="submit" ${canChange && !state.busy ? '' : 'disabled'}>Сохранить и проверить</button>
            <button class="button secondary" type="button" data-action="close-api-settings">Отмена</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function renderLogin() {
  return `
    <div class="login-wrap">
      <section class="card login-card">
        <div class="login-brand"><div class="brand-mark">МО</div><div><div class="brand-name">Максимум Операции</div><div class="brand-caption">Заявки на обслуживание</div></div></div>
        <h2>Вход в систему</h2>
        <p>Войдите под своей учётной записью, чтобы создать или обработать заявку.</p>
        <form id="login-form" class="form-stack">
          <div class="field"><label for="username">Логин</label><input id="username" name="username" autocomplete="username" required maxlength="80"></div>
          <div class="field"><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256"></div>
          <div class="login-actions"><button class="button" type="submit" ${state.busy ? 'disabled' : ''}>Войти</button></div>
        </form>
        <div class="notice info space-top">Для получения доступа обратитесь к главному администратору.</div>
      </section>
    </div>
  `;
}

function renderView() {
  if (!NAV_ITEMS[currentUser()?.role]) {
    return '<div class="notice error">Для этой учётной записи веб-доступ не настроен. Обратитесь к главному администратору.</div>';
  }
  if (hasRole('tenant')) return renderTenantWorkspace();
  if (hasRole('master')) return renderMasterTasks();
  switch (state.tab) {
    case 'requests': return renderRequests();
    case 'references': return renderReferences();
    case 'settings': return renderSettings();
    case 'account': return renderAccount();
    default: return renderDashboard();
  }
}

function renderDashboard() {
  if (!state.dashboard) {
    return `<div class="page-tools"><div><h2>Сводка организации</h2><p>Общее состояние заявок по статусам.</p></div><button class="button secondary" type="button" data-action="refresh-dashboard">Обновить</button></div><div class="card empty-state">Загрузка сводки…</div>`;
  }
  const data = state.dashboard;
  return `
    <div class="page-tools"><div><h2>Обзор организации</h2><p>Текущая статистика заявок и последние обращения.</p></div><button class="button secondary" type="button" data-action="refresh-dashboard">Обновить</button></div>
    <section class="stats-grid">
      ${statCard('Всего заявок', data.total, 'За всё время', '▦')}
      ${statCard('Новые', data.new, 'Ожидают назначения', '◷')}
      ${statCard('В работе', data.inProgress, 'Назначены мастерам', '↗')}
      ${statCard('Завершены', data.done, 'С фотоотчётом', '✓')}
    </section>
    <section class="card">
      <div class="card-title"><div><h3>Последние заявки</h3><p>Пять последних обращений во всей организации</p></div><button class="button ghost small" type="button" data-tab="requests">Все заявки →</button></div>
      ${renderRequestTable(data.latestRequests || [])}
    </section>
  `;
}

function renderMasterTasks() {
  if (state.selectedRequest) return renderMasterTaskDetail(state.selectedRequest);

  const views = {
    'master-available': {
      title: 'Доступные задачи',
      description: 'Возьмите задачу, которую готовы выполнить.',
      empty: 'Сейчас доступных задач нет.',
    },
    'master-current': {
      title: 'Текущие задачи',
      description: 'Задачи, которые вы взяли в работу.',
      empty: 'У вас пока нет задач в работе.',
    },
    'master-history': {
      title: 'История задач',
      description: 'Завершённые вами задачи.',
      empty: 'Завершённых задач пока нет.',
    },
  };
  const view = views[state.tab] || views['master-available'];
  return `
    <div class="page-tools">
      <div><h2>${view.title}</h2><p>${view.description}</p></div>
      <button class="button secondary" type="button" data-action="refresh-master-tasks" ${state.busy ? 'disabled' : ''}>Обновить</button>
    </div>
    ${renderMasterTaskList(state.requests, state.tab, view.empty)}
    ${state.requestNextCursor ? '<div class="form-actions"><button class="button secondary" type="button" data-action="next-requests">Показать ещё</button></div>' : ''}
  `;
}

function renderMasterTaskList(items, tab, emptyMessage) {
  if (!items.length) {
    const message = state.busy ? 'Загружаем задачи…' : emptyMessage;
    return `<section class="card master-empty"><div class="empty-icon">◷</div><strong>${message}</strong></section>`;
  }
  return `<div class="master-task-list">${items.map((item) => renderMasterTaskCard(item, tab)).join('')}</div>`;
}

function renderMasterTaskCard(request, tab) {
  const dateLabel = tab === 'master-history' ? 'Завершена' : 'Создана';
  const date = tab === 'master-history' ? request.completedAt : request.createdAt;
  const detailsButton = `<button class="button secondary" type="button" data-action="open-master-task" data-id="${escapeHtml(request.id)}">${tab === 'master-current' ? 'Открыть задачу' : 'Подробнее'}</button>`;
  return `
    <article class="card master-task-card">
      <div class="master-task-header">
        <div><span class="status status-${escapeHtml(request.status)}">${escapeHtml(STATUS_NAMES[request.status] || request.status)}</span><h3>${escapeHtml(request.categoryName)}</h3></div>
        <time>${dateLabel}: ${escapeHtml(displayDate(date))}</time>
      </div>
      <p class="master-task-location">${escapeHtml(request.tenantName)} · этаж ${escapeHtml(request.floorSnapshot || '—')}</p>
      ${request.comment ? `<p class="master-task-comment">${escapeHtml(request.comment)}</p>` : ''}
      <div class="master-task-actions">
        ${tab === 'master-available'
          ? `<button class="button" type="button" data-action="assign-self" data-id="${escapeHtml(request.id)}" data-version="${escapeHtml(request.version)}" ${state.busy ? 'disabled' : ''}>Взять задачу</button>${detailsButton}`
          : detailsButton}
      </div>
    </article>
  `;
}

function renderMasterTaskDetail(request) {
  const canTake = request.status === 'new';
  const canComplete = request.status === 'in_progress';
  return `
    <section class="card master-task-detail">
      <div class="card-title">
        <div><h2>${escapeHtml(request.categoryName)}</h2><p>${escapeHtml(request.tenantName)} · этаж ${escapeHtml(request.floorSnapshot || '—')}</p></div>
        <button class="button secondary small" type="button" data-action="close-request">К списку</button>
      </div>
      <div class="master-task-facts">
        ${requestStatus(request.status)}
        <span>Создана ${escapeHtml(displayDate(request.createdAt))}</span>
        ${request.completedAt ? `<span>Завершена ${escapeHtml(displayDate(request.completedAt))}</span>` : ''}
      </div>
      ${request.comment ? `<p class="master-task-comment">${escapeHtml(request.comment)}</p>` : '<p class="muted">Описание не указано.</p>'}
      <section><h3>Комментарии</h3>${renderCommentHistory(request)}</section>
      ${request.photoReports?.length ? `
        <section class="master-reports">
          <h3>Фотографии к заявке</h3>
          ${renderPhotoReports(request)}
        </section>` : ''}
      ${canTake ? `<div class="master-task-actions"><button class="button" type="button" data-action="assign-self" data-id="${escapeHtml(request.id)}" data-version="${escapeHtml(request.version)}" ${state.busy ? 'disabled' : ''}>Взять задачу</button></div>` : ''}
      ${canComplete ? `
        <form id="complete-form" class="form-stack master-complete-form">
          <div class="field"><span class="field-label">Фото выполненной работы</span>${renderPhotoPicker('completion-photo-files')}<span class="form-note">Выберите до 3 фотографий. Можно оставить комментарий.</span></div>
          ${renderSelectedPhotos(state.completionPhotoFiles, state.completionPhotoPreviewUrls, 'completion')}
          <div class="field"><label for="completion-comment">Комментарий</label><textarea id="completion-comment" name="comment" maxlength="4000" placeholder="Что было сделано?"></textarea></div>
          <div class="form-actions"><button class="button" type="submit" ${state.busy || !state.completionPhotoFiles.length ? 'disabled' : ''}>Завершить задачу</button></div>
        </form>` : ''}
    </section>
  `;
}

function renderTenantWorkspace() {
  if (state.selectedRequest) return renderTenantRequestDetail(state.selectedRequest);
  return state.tab === 'tenant-history'
    ? renderTenantHistory()
    : renderTenantCreate();
}

function renderTenantCreate() {
  return `
    <div class="page-tools">
      <div><h2>Создать заявку</h2><p>Выберите категорию и коротко опишите проблему.</p></div>
      <button class="button secondary" type="button" data-tab="tenant-history">История заявок</button>
    </div>
    ${renderCreateRequest()}
  `;
}

function renderTenantHistory() {
  return `
    <div class="page-tools">
      <div><h2>История заявок</h2><p>Все обращения вашего магазина и их статус.</p></div>
      <button class="button secondary" type="button" data-action="load-requests" ${state.busy ? 'disabled' : ''}>Обновить</button>
    </div>
    ${state.requests.length
      ? `<div class="tenant-request-list">${state.requests.map(renderTenantRequestCard).join('')}</div>`
      : `<section class="card empty-state">${state.busy ? 'Загружаем заявки…' : 'Заявок пока нет.'}</section>`}
    ${state.requestNextCursor ? '<div class="form-actions"><button class="button secondary" type="button" data-action="next-requests">Показать ещё</button></div>' : ''}
    <div class="form-actions"><button class="button" type="button" data-tab="tenant-new">Создать заявку</button></div>
  `;
}

function renderTenantRequestCard(request) {
  const canDelete = request.status === 'new' && !request.assignedTo;
  return `
    <article class="card tenant-request-card">
      <div class="tenant-request-heading">
        <div><h3>${escapeHtml(request.categoryName)}</h3><span>${requestStatus(request.status)}</span></div>
        <time>${escapeHtml(displayDate(request.createdAt))}</time>
      </div>
      ${request.comment ? `<p>${escapeHtml(request.comment)}</p>` : ''}
      ${request.assignedToName ? `<p class="tenant-assignee">Исполнитель: ${escapeHtml(request.assignedToName)}</p>` : ''}
      <div class="tenant-request-actions">
        <button class="button secondary" type="button" data-action="open-tenant-request" data-id="${escapeHtml(request.id)}">Подробнее</button>
        ${canDelete ? `<button class="button danger" type="button" data-action="delete-request" data-id="${escapeHtml(request.id)}">Удалить</button>` : ''}
      </div>
    </article>
  `;
}

function renderTenantRequestDetail(request) {
  const canDelete = request.status === 'new' && !request.assignedTo;
  const canAttachPhotos = request.status !== 'done';
  const comments = renderCommentHistory(request);
  return `
    <section class="card tenant-request-detail" id="request-detail">
      <div class="card-title">
        <div><h2>${escapeHtml(request.categoryName)}</h2><p>${requestStatus(request.status)} · ${escapeHtml(displayDate(request.createdAt))}</p></div>
        <button class="button secondary small" type="button" data-action="close-request">К истории</button>
      </div>
      <div class="tenant-request-description">${escapeHtml(request.comment || 'Описание не указано.')}</div>
      ${request.assignedToName ? `<div class="tenant-assignee">Исполнитель: <strong>${escapeHtml(request.assignedToName)}</strong></div>` : ''}
      <section><h3>Комментарии</h3>${comments}</section>
      ${request.photoReports?.length ? `<section><h3>Фотографии (${request.photoReports.length})</h3>${renderPhotoReports(request)}</section>` : ''}
      ${canAttachPhotos ? `
        <form id="request-photos-form" class="form-stack">
          <div class="field"><span class="field-label">Добавить фотографии</span>${renderPhotoPicker('request-photo-files')}<span class="form-note">До 3 фотографий за раз.</span></div>
          ${renderSelectedPhotos(state.requestPhotoFiles, state.requestPhotoPreviewUrls, 'request')}
          <div class="form-actions"><button class="button secondary" type="submit" ${state.busy || !state.requestPhotoFiles.length ? 'disabled' : ''}>Добавить фото</button></div>
        </form>` : ''}
      ${request.status === 'done' ? `
        <form id="reopen-request-form" class="form-stack">
          <div class="field"><label for="reopen-comment">Почему нужно продолжить работу?</label><textarea id="reopen-comment" name="comment" maxlength="4000" required placeholder="Оставьте комментарий для исполнителя"></textarea></div>
          <div class="form-actions"><button class="button" type="submit" ${state.busy ? 'disabled' : ''}>Открыть задачу повторно</button></div>
        </form>` : ''}
      <div class="tenant-request-actions">
        ${canDelete ? `<button class="button danger" type="button" data-action="delete-request" data-id="${escapeHtml(request.id)}">Удалить заявку</button>` : ''}
      </div>
    </section>
  `;
}

function renderCommentHistory(request) {
  const comments = (request.events || []).flatMap((event) => {
    const text = event.details?.comment
      || (event.eventType === 'request.created' ? request.comment : null);
    return text ? [{ event, text }] : [];
  });
  if (!comments.length) return '<p class="muted">Комментариев пока нет.</p>';
  return `<div class="comment-history">${comments.map(({ event, text }) => `
    <article class="comment-entry">
      <div class="comment-entry-meta"><strong>${escapeHtml(event.actorName || 'Пользователь')}</strong><time>${escapeHtml(displayDate(event.occurredAt))}</time></div>
      <p>${escapeHtml(text)}</p>
    </article>
  `).join('')}</div>`;
}

function renderPhotoPicker(id) {
  return `
    <label class="photo-file-picker" for="${escapeHtml(id)}">
      <input id="${escapeHtml(id)}" class="photo-file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple>
      <span class="photo-file-button"><span aria-hidden="true">＋</span> Выбрать фотографии</span>
    </label>
  `;
}

function renderSelectedPhotos(files, previewUrls, kind) {
  if (!files.length) return '';
  return `<div class="upload-preview-list">${files.map((file, index) => `
    <div class="upload-preview">
      <img src="${escapeHtml(previewUrls[index])}" alt="Предварительный просмотр ${escapeHtml(file.name)}">
      <div><strong>${escapeHtml(file.name)}</strong><span>${escapeHtml(displaySize(file.size))}</span></div>
      <button class="button secondary small" type="button" data-action="remove-${kind}-photo" data-index="${index}">Убрать</button>
    </div>
  `).join('')}</div>`;
}

function renderPhotoReports(request) {
  return `<div class="photo-grid">${request.photoReports.map((photo) => {
    const previewUrl = state.photoThumbnails[photo.id];
    const previewError = state.photoThumbnailErrors[photo.id];
    const preview = previewUrl
      ? `<img src="${escapeHtml(previewUrl)}" alt="" loading="lazy" decoding="async">`
      : `<span>${previewError ? 'Превью недоступно' : 'Загружаем превью…'}</span>`;
    return `
      <div class="photo-item">
        <button class="photo-preview" type="button" data-action="view-photo" data-request="${escapeHtml(request.id)}" data-report="${escapeHtml(photo.id)}" aria-label="Открыть фотоотчёт">${preview}</button>
        <div class="photo-meta">${escapeHtml(displaySize(photo.sizeBytes))} · ${escapeHtml(displayDate(photo.createdAt))}${previewError ? `<br>${escapeHtml(previewError)}` : ''}</div>
        <button class="button secondary small" type="button" data-action="download-photo" data-request="${escapeHtml(request.id)}" data-report="${escapeHtml(photo.id)}">Скачать</button>
      </div>
    `;
  }).join('')}</div>`;
}

function statCard(label, value, caption, icon) {
  return `<div class="stat-card"><div class="stat-label">${icon} &nbsp;${escapeHtml(label)}</div><div class="stat-value">${Number(value) || 0}</div><div class="stat-caption">${escapeHtml(caption)}</div></div>`;
}

function tenantOptions(selected = '') {
  return `<option value="">Выберите магазин</option>${state.tenants.map((tenant) => `
    <option value="${escapeHtml(tenant.id)}" ${selected === tenant.id ? 'selected' : ''} ${tenant.isActive ? '' : 'disabled'}>
      ${escapeHtml(tenant.name)} · ${escapeHtml(tenant.floor)}${tenant.isActive ? '' : ' (неактивен)'}
    </option>
  `).join('')}`;
}

function categoryOptions(selected = '') {
  return `<option value="">Выберите категорию</option>${state.categories.map((category) => `
    <option value="${escapeHtml(category.id)}" ${selected === category.id ? 'selected' : ''} ${category.isActive ? '' : 'disabled'}>
      ${escapeHtml(category.name)}${category.isActive ? '' : ' (неактивна)'}
    </option>
  `).join('')}`;
}

function renderRequests() {
  const filters = state.requestFilters;
  const canCreate = hasRole('tenant');
  return `
    <div class="page-tools"><div><h2>Заявки</h2><p>Фильтрация, история, назначение и завершение с фотоотчётом.</p></div><div class="tool-actions"><button class="button secondary" type="button" data-action="load-requests">Обновить список</button></div></div>
    ${canCreate ? renderCreateRequest() : ''}
    <section class="card">
      <div class="card-title"><div><h3>Фильтры</h3><p>Можно отфильтровать заявки по статусу, магазину, исполнителю и дате.</p></div></div>
      <form id="request-filter-form" class="form-stack">
        <div class="field-grid four">
          <div class="field"><span class="field-label">Статусы</span><div class="status-filter-list">${Object.entries(STATUS_NAMES).map(([key, label]) => `<label class="checkbox-field"><input type="checkbox" name="status" value="${key}" ${(filters.statuses || []).includes(key) ? 'checked' : ''}>${label}</label>`).join('')}</div></div>
          <div class="field"><label for="filter-tenant">Магазин</label><select id="filter-tenant" name="tenantId"><option value="">Все магазины</option>${tenantOptions(filters.tenantId || '')}</select></div>
          <div class="field"><label for="filter-assignee">UUID исполнителя</label><input id="filter-assignee" name="assignedTo" value="${escapeHtml(filters.assignedTo || '')}" placeholder="Необязательно"></div>
          <div class="field"><label for="filter-limit">Лимит (1–100)</label><input id="filter-limit" name="limit" type="number" min="1" max="100" value="${escapeHtml(filters.limit || 30)}"></div>
        </div>
        <div class="field-grid">
          <div class="field"><label for="created-after">Создана после</label><input id="created-after" name="createdAfter" type="datetime-local" value="${escapeHtml(filters.createdAfter || '')}"></div>
          <div class="field"><label for="created-before">Создана до</label><input id="created-before" name="createdBefore" type="datetime-local" value="${escapeHtml(filters.createdBefore || '')}"></div>
        </div>
        <div class="form-actions"><button class="button" type="submit">Применить фильтры</button><button class="button secondary" type="button" data-action="clear-request-filters">Сбросить</button></div>
      </form>
    </section>
    <section class="card">
      <div class="card-title"><div><h3>Список заявок</h3><p>${state.requests.length} записей на этой странице</p></div><div class="tool-actions"><button class="button secondary small" type="button" data-action="next-requests" ${state.requestNextCursor ? '' : 'disabled'}>Следующая страница →</button></div></div>
      ${renderRequestTable(state.requests)}
    </section>
    ${state.selectedRequest ? renderRequestDetail(state.selectedRequest) : ''}
  `;
}

function renderCreateRequest() {
  const pending = state.pendingRequest;
  return `
    <section class="card">
      <div class="card-title"><div><h3>Новая заявка</h3><p>Укажите категорию и опишите, что требуется обслужить.</p></div></div>
      <form id="create-request-form" class="form-stack">
        <div class="field"><label for="create-category">Категория</label><select id="create-category" name="categoryId" required>${categoryOptions(pending?.payload.categoryId || '')}</select></div>
        <div class="field"><label for="create-comment">Что случилось?</label><textarea id="create-comment" name="comment" maxlength="4000" placeholder="Коротко опишите проблему">${escapeHtml(pending?.payload.comment || '')}</textarea></div>
        <div class="field"><span class="field-label">Фото для исполнителя</span>${renderPhotoPicker('create-photo-files')}<span class="form-note">Можно приложить до 3 фотографий.</span></div>
        ${renderSelectedPhotos(state.requestPhotoFiles, state.requestPhotoPreviewUrls, 'request')}
        <div class="form-actions"><button class="button" type="submit" ${state.busy ? 'disabled' : ''}>${pending ? 'Повторить отправку' : 'Отправить заявку'}</button>
          ${pending ? '<span class="form-note">Повторная отправка использует тот же запрос.</span>' : ''}</div>
      </form>
    </section>
  `;
}

function renderRequestTable(items) {
  if (!items.length) {
    return `<div class="empty-state"><div><div class="empty-icon">◷</div><strong>Заявок пока нет</strong>Попробуйте изменить фильтры или обновить список.</div></div>`;
  }
  return `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Заявка</th><th>Магазин</th><th>Категория</th><th>Статус</th><th>Создана</th><th>Версия</th></tr></thead>
      <tbody>${items.map((item) => `
        <tr>
          <td><button class="row-button" type="button" data-action="open-request" data-id="${escapeHtml(item.id)}">${escapeHtml(item.id.slice(0, 8))}…</button><div class="table-secondary">Этаж ${escapeHtml(item.floorSnapshot || '—')}</div></td>
          <td>${escapeHtml(item.tenantName)}</td><td>${escapeHtml(item.categoryName)}</td><td>${requestStatus(item.status)}</td>
          <td>${escapeHtml(displayDate(item.createdAt))}</td><td>${escapeHtml(item.version)}</td>
        </tr>`).join('')}</tbody>
    </table></div>
  `;
}

function detailItem(label, value) {
  return `<div class="detail-item"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value || '—')}</dd></div>`;
}

function renderRequestDetail(request) {
  const canAssign = hasRole('admin', 'master') && request.status === 'new';
  const canComplete = hasRole('admin', 'master') && request.status === 'in_progress';
  const canMasterSelfAssign = hasRole('master') && request.status === 'new';
  const events = request.events || [];
  return `
    <section class="card" id="request-detail">
      <div class="card-title">
        <div><h3>Заявка ${escapeHtml(request.id.slice(0, 8))}…</h3><p>${escapeHtml(request.tenantName)} · ${escapeHtml(request.categoryName)}</p></div>
        <div class="tool-actions">${requestStatus(request.status)}<button class="button secondary small" type="button" data-action="close-request">Закрыть</button></div>
      </div>
      <div class="detail-grid">
        <div class="form-stack">
          <div class="detail-list">
            ${detailItem('ID', request.id)}
            ${detailItem('Статус / версия', `${STATUS_NAMES[request.status] || request.status} · ${request.version}`)}
            ${detailItem('Магазин / этаж', `${request.tenantName} · ${request.floorSnapshot}`)}
            ${detailItem('Категория', request.categoryName)}
            ${detailItem('Создана', displayDate(request.createdAt))}
            ${detailItem('Завершена', displayDate(request.completedAt))}
            ${detailItem('ID автора', request.createdBy)}
            ${detailItem('Исполнитель', request.assignedToName || 'Не назначен')}
          </div>
          <div class="notice info">${escapeHtml(request.comment || 'Комментарий не указан')}</div>
          ${canMasterSelfAssign ? `<div class="form-actions"><button class="button" type="button" data-action="assign-self" data-id="${escapeHtml(request.id)}">Назначить себе</button><span class="form-note">Версия ${escapeHtml(request.version)} отправится для защиты от конфликта.</span></div>` : ''}
          ${canAssign && hasRole('admin') ? `
            <form id="assign-form" class="form-stack">
              <div class="field"><label for="master-id">UUID активного мастера</label><input id="master-id" name="masterId" required placeholder="UUID пользователя с ролью master"></div>
              <div class="form-actions"><button class="button" type="submit">Назначить мастера</button><span class="form-note">Назначение переводит заявку в статус «В работе».</span></div>
            </form>` : ''}
          ${canComplete ? `
            <form id="complete-form" class="form-stack">
              <div class="field"><span class="field-label">Фото выполненной работы</span>${renderPhotoPicker('completion-photo-files')}<span class="form-note">Выберите до 3 фотографий.</span></div>
              ${renderSelectedPhotos(state.completionPhotoFiles, state.completionPhotoPreviewUrls, 'completion')}
              <div class="field"><label for="completion-comment-admin">Комментарий к выполнению</label><textarea id="completion-comment-admin" name="comment" maxlength="4000" placeholder="Что было сделано?"></textarea></div>
              <div class="form-actions"><button class="button" type="submit" ${state.busy || !state.completionPhotoFiles.length ? 'disabled' : ''}>Загрузить фото и завершить</button><span class="form-note">Заявка будет завершена после успешной загрузки.</span></div>
            </form>` : ''}
        </div>
        <div class="form-stack">
          <section><div class="card-title"><div><h3>История событий</h3><p>${events.length} событий</p></div></div>
            ${events.length ? `<div class="event-list">${events.map((event) => `<div class="event-item"><div class="event-marker"></div><div><div class="event-name">${escapeHtml(EVENT_NAMES[event.eventType] || event.eventType)}</div><div class="event-date">${escapeHtml(displayDate(event.occurredAt))} · ${escapeHtml(event.actorId.slice(0, 8))}…</div>${Object.keys(event.details || {}).length ? `<pre class="event-details">${escapeHtml(JSON.stringify(event.details, null, 2))}</pre>` : ''}</div></div>`).join('')}</div>` : '<div class="muted">История пуста</div>'}
          </section>
          <section><div class="card-title"><div><h3>Фотоотчёты</h3><p>${(request.photoReports || []).length} файлов</p></div></div>
                ${request.photoReports?.length ? renderPhotoReports(request) : '<div class="muted">Фотоотчёт пока не добавлен.</div>'}
          </section>
        </div>
      </div>
    </section>
  `;
}

function renderReferences() {
  const admin = hasRole('admin');
  return `
    <div class="page-tools"><div><h2>Магазины и категории</h2><p>Настройте справочники, используемые при создании заявок.</p></div>
      <div class="tool-actions"><label class="checkbox-field"><input type="checkbox" id="include-inactive" ${state.includeInactive ? 'checked' : ''}>Показать неактивные</label><button class="button secondary" type="button" data-action="load-references">Обновить</button></div>
    </div>
    ${admin ? `
      <div class="notice info space-top">Учётные записи администраторов магазинов и исполнителей создаются через CLI backend.</div>
      <div class="detail-grid">
        <section class="card"><div class="card-title"><div><h3>Добавить магазин</h3><p>Название и этаж обязательны.</p></div></div>
          <form id="create-tenant-form" class="form-stack"><div class="field"><label for="tenant-name">Название</label><input id="tenant-name" name="name" maxlength="120" required></div><div class="field"><label for="tenant-floor">Этаж / расположение</label><input id="tenant-floor" name="floor" maxlength="120" required></div><div class="form-actions"><button class="button" type="submit">Создать магазин</button></div></form>
        </section>
        <section class="card"><div class="card-title"><div><h3>Добавить категорию</h3><p>Название должно быть уникальным.</p></div></div>
          <form id="create-category-form" class="form-stack"><div class="field"><label for="category-name">Название</label><input id="category-name" name="name" maxlength="120" required></div><div class="form-actions"><button class="button" type="submit">Создать категорию</button></div></form>
        </section>
      </div>` : '<div class="notice info">Просмотр доступен авторизованным пользователям; создавать и изменять справочники может только администратор.</div>'}
    <div class="detail-grid space-top">
      <section class="card"><div class="card-title"><div><h3>Магазины</h3><p>${state.tenants.length} записей</p></div></div>${renderTenantTable()}</section>
      <section class="card"><div class="card-title"><div><h3>Категории</h3><p>${state.categories.length} записей</p></div></div>${renderCategoryTable()}</section>
    </div>
  `;
}

function renderSettings() {
  return `
    <div class="page-tools"><div><h2>Хранение фотографий</h2><p>Настройка применяется ко всем фотоотчётам организации.</p></div></div>
    <section class="card retention-settings">
      <div class="card-title"><div><h3>Срок хранения</h3><p>После окончания срока фото и миниатюры удаляются автоматически.</p></div></div>
      <form id="photo-retention-form" class="form-stack">
        <div class="field">
          <label for="photo-retention-days">Удалять фото через</label>
          <select id="photo-retention-days" name="photoRetentionDays">
            ${[7, 30, 90, 365].map((days) => `<option value="${days}" ${state.photoRetentionDays === days ? 'selected' : ''}>${days} ${days === 7 ? 'дней (по умолчанию)' : 'дней'}</option>`).join('')}
          </select>
        </div>
        <div class="form-actions"><button class="button" type="submit" ${state.busy ? 'disabled' : ''}>Сохранить</button></div>
      </form>
    </section>
  `;
}

function renderTenantTable() {
  if (!state.tenants.length) return '<div class="empty-state">Список магазинов пуст.</div>';
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Магазин / ID</th>${hasRole('admin') ? '<th>Редактирование</th><th>Состояние</th>' : '<th>Этаж</th>'}</tr></thead><tbody>${state.tenants.map((tenant) => `<tr><td><span class="table-primary">${escapeHtml(tenant.name)}</span><div class="table-secondary">${escapeHtml(tenant.id)}</div>${hasRole('admin') ? `<div class="table-secondary">Этаж: ${escapeHtml(tenant.floor)}</div>` : ''}</td>${hasRole('admin') ? `<td><form id="update-tenant-${escapeHtml(tenant.id)}" class="reference-edit-form"><input class="inline-input" name="name" aria-label="Название магазина" maxlength="120" required value="${escapeHtml(tenant.name)}"><input class="inline-input" name="floor" aria-label="Этаж магазина" maxlength="120" required value="${escapeHtml(tenant.floor)}"><button class="button secondary small" type="submit">Сохранить</button></form></td><td><span class="status ${tenant.isActive ? 'status-done' : 'status-inactive'}">${tenant.isActive ? 'Активен' : 'Неактивен'}</span><button class="button ${tenant.isActive ? 'danger' : 'secondary'} small block-top" type="button" data-action="toggle-tenant" data-id="${escapeHtml(tenant.id)}" data-active="${tenant.isActive}">${tenant.isActive ? 'Деактивировать' : 'Активировать'}</button></td>` : `<td>${escapeHtml(tenant.floor)}</td>`}</tr>`).join('')}</tbody></table></div>`;
}

function renderCategoryTable() {
  if (!state.categories.length) return '<div class="empty-state">Список категорий пуст.</div>';
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Категория / ID</th>${hasRole('admin') ? '<th>Редактирование</th><th>Состояние</th>' : ''}</tr></thead><tbody>${state.categories.map((category) => `<tr><td><span class="table-primary">${escapeHtml(category.name)}</span><div class="table-secondary">${escapeHtml(category.id)}</div></td>${hasRole('admin') ? `<td><form id="update-category-${escapeHtml(category.id)}" class="reference-edit-form"><input class="inline-input" name="name" aria-label="Название категории" maxlength="120" required value="${escapeHtml(category.name)}"><button class="button secondary small" type="submit">Сохранить</button></form></td><td><span class="status ${category.isActive ? 'status-done' : 'status-inactive'}">${category.isActive ? 'Активна' : 'Неактивна'}</span><button class="button ${category.isActive ? 'danger' : 'secondary'} small block-top" type="button" data-action="toggle-category" data-id="${escapeHtml(category.id)}" data-active="${category.isActive}">${category.isActive ? 'Деактивировать' : 'Активировать'}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

function renderAccount() {
  const user = currentUser();
  if (!user) return '';
  return `
    <div class="page-tools"><div><h2>Профиль</h2><p>Информация об учётной записи.</p></div><button class="button danger" type="button" data-action="logout">Выйти</button></div>
    <section class="card">
      <div class="card-title"><div><h3>Личные данные</h3><p>${escapeHtml(roleName(user.role))}</p></div><span class="role-pill">${escapeHtml(roleName(user.role))}</span></div>
      <dl class="detail-list">
        ${detailItem('Имя', user.displayName)}
        ${detailItem('Логин', user.username)}
        ${detailItem('ID магазина', user.tenantId)}
        ${detailItem('Учётная запись', user.isActive ? 'Активна' : 'Неактивна')}
      </dl>
      <div class="form-actions"><button class="button secondary" type="button" data-action="load-me">Обновить профиль</button></div>
    </section>
  `;
}

async function checkHealth(showMessage = false) {
  try {
    const result = await api('/health', { authenticated: false, timeout: 8000 });
    if (result.status !== 'ok') throw new Error('Backend ответил, но состояние health не равно ok.');
    state.connection = 'online';
    if (showMessage) setMessage('Сервис доступен.');
  } catch (error) {
    state.connection = 'offline';
    if (showMessage) setError(new Error(errorText(error)));
  }
  render();
}

async function connectServer(form) {
  const apiUrl = new FormData(form).get('apiUrl');
  const response = await fetch('/__config', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiUrl }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    state.apiSettingsOpen = false;
    throw new Error(result?.error || 'Не удалось сохранить адрес API.');
  }

  const changed = state.apiUrl !== result.apiUrl;
  state.apiUrl = result.apiUrl;
  state.canChangeApi = result.canChangeApi;
  state.apiSettingsOpen = false;
  if (changed) {
    clearAccountData();
    state.session = null;
    sessionStorage.removeItem('maxops-web-session');
  }
  await checkHealth(false);
  if (state.connection === 'online') {
    setMessage(changed ? 'Адрес API обновлён, соединение установлено.' : 'Соединение с API проверено.');
  } else {
    setError(new Error(`Адрес сохранён (${state.apiUrl}), но API не отвечает.`));
  }
}

async function loadReferences() {
  const inactive = state.includeInactive ? '?includeInactive=true' : '';
  const [tenants, categories] = await Promise.all([
    api(`/tenants${inactive}`),
    api(`/categories${inactive}`),
  ]);
  state.tenants = tenants;
  state.categories = categories;
}

async function loadPhotoRetention() {
  const settings = await api('/settings/photo-retention');
  state.photoRetentionDays = settings.photoRetentionDays;
}

function requestQuery(filters = state.requestFilters, cursor = '') {
  const params = new URLSearchParams();
  for (const status of filters.statuses || []) params.append('status', status);
  if (filters.tenantId) params.set('tenantId', filters.tenantId);
  if (filters.assignedTo) params.set('assignedTo', filters.assignedTo);
  if (filters.createdAfter) params.set('createdAfter', new Date(filters.createdAfter).toISOString());
  if (filters.createdBefore) params.set('createdBefore', new Date(filters.createdBefore).toISOString());
  params.set('limit', String(filters.limit || 30));
  if (cursor) params.set('cursor', cursor);
  return params.toString();
}

async function loadRequests(cursor = '') {
  const result = await api(`/requests?${requestQuery(state.requestFilters, cursor)}`);
  state.requests = result.items || [];
  state.requestNextCursor = result.nextCursor;
  state.requestCursor = cursor;
}

async function loadMasterRequests(tab = state.tab, cursor = '') {
  const user = currentUser();
  const status = {
    'master-available': 'new',
    'master-current': 'in_progress',
    'master-history': 'done',
  }[tab];
  if (!user || user.role !== 'master' || !status) {
    throw new Error('Не удалось определить список задач исполнителя.');
  }
  const params = new URLSearchParams({ limit: '30' });
  params.set('status', status);
  if (tab !== 'master-available') params.set('assignedTo', user.id);
  if (cursor) params.set('cursor', cursor);
  const result = await api(`/requests?${params}`);
  state.requests = cursor ? [...state.requests, ...(result.items || [])] : result.items || [];
  state.requestNextCursor = result.nextCursor;
  state.requestCursor = cursor;
}

async function loadRequest(id) {
  clearRequestPhotoPreview();
  clearPhotoPreview();
  clearPhotoThumbnails();
  if (hasRole('tenant')) state.tab = 'tenant-history';
  else if (!hasRole('master')) state.tab = 'requests';
  state.selectedRequest = await api(`/requests/${encodeURIComponent(id)}`);
  void preloadPhotoThumbnails(state.selectedRequest);
  requestAnimationFrame(() => {
    document.querySelector('#request-detail, .master-task-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

async function refreshCurrentData() {
  const user = currentUser();
  if (!user) return;
  const tasks = [];
  if (user.role === 'admin') {
    tasks.push(api('/dashboard/summary').then((value) => { state.dashboard = value; }));
    tasks.push(loadPhotoRetention());
  }
  if (user.role === 'master') {
    state.tab = 'master-available';
    tasks.push(loadMasterRequests('master-available'));
  } else {
    if (user.role === 'admin') {
      tasks.push(loadReferences());
    } else {
      tasks.push(api('/categories').then((categories) => { state.categories = categories; }));
    }
    tasks.push(loadRequests());
  }
  const results = await Promise.allSettled(tasks);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

async function perform(action) {
  if (state.busy) return;
  state.busy = true;
  render();
  try {
    await action();
  } catch (error) {
    setError(new Error(errorText(error)));
  } finally {
    state.busy = false;
    render();
  }
}

async function login(form) {
  const values = Object.fromEntries(new FormData(form));
  const session = await api('/auth/login', { method: 'POST', body: values, authenticated: false });
  clearAccountData();
  state.session = session;
  sessionStorage.setItem('maxops-web-session', JSON.stringify(session));
  state.tab = session.user.role === 'master'
    ? 'master-available'
    : session.user.role === 'tenant' ? 'tenant-new' : 'dashboard';
  state.selectedRequest = null;
  await refreshCurrentData();
  await checkHealth(false);
  setMessage(`Вы вошли как ${session.user.displayName} (${roleName(session.user.role)})`);
}

async function logout() {
  const refreshToken = state.session?.refreshToken;
  try {
    if (refreshToken) {
      await api('/auth/logout', { method: 'POST', body: { refreshToken } });
    }
  } finally {
    clearAccountData();
    if (state.photoModalUrl) URL.revokeObjectURL(state.photoModalUrl);
    state.photoModalUrl = null;
    state.photoModalName = '';
    state.session = null;
    sessionStorage.removeItem('maxops-web-session');
    setMessage('Вы вышли из аккаунта.');
  }
}

async function submitRequest(form) {
  const values = Object.fromEntries(new FormData(form));
  const user = currentUser();
  if (!user?.tenantId) throw new Error('Для учётной записи не выбран магазин.');
  const payload = {
    tenantId: user.tenantId,
    categoryId: values.categoryId,
    comment: values.comment.trim() || null,
  };
  const previous = state.pendingRequest?.payload;
  const samePayload = previous
    && previous.tenantId === payload.tenantId
    && previous.categoryId === payload.categoryId
    && previous.comment === payload.comment;
  if (!samePayload) {
    state.pendingRequest = {
      payload: { ...payload, clientRequestId: makeUuid() },
      idempotencyKey: makeUuid(),
    };
  }
  const pending = state.pendingRequest;
  const request = await api('/requests', {
    method: 'POST',
    body: pending.payload,
    headers: { 'Idempotency-Key': pending.idempotencyKey },
  });
  state.pendingRequest = null;
  const selectedPhotos = [...state.requestPhotoFiles];
  if (selectedPhotos.length) {
    try {
      await uploadRequestPhotos(request, selectedPhotos);
      clearRequestPhotoPreview();
    } catch (error) {
      state.tab = 'tenant-history';
      state.selectedRequest = await api(`/requests/${encodeURIComponent(request.id)}`);
      void preloadPhotoThumbnails(state.selectedRequest);
      await loadRequests();
      throw new Error(`Заявка создана, но фото не загружены: ${errorText(error)}. Повторите загрузку в карточке заявки.`);
    }
  }
  state.selectedRequest = null;
  state.tab = 'tenant-history';
  await loadRequests();
  setMessage(`Заявка создана: ${request.id}`);
}

async function uploadRequestPhotos(request, files) {
  const body = new FormData();
  files.forEach((file) => body.append('files', file));
  await api(`/requests/${encodeURIComponent(request.id)}/photos?expectedVersion=${request.version}`, {
    method: 'POST',
    body,
  });
}

async function addRequestPhotos(form) {
  const request = state.selectedRequest;
  if (!request || !state.requestPhotoFiles.length) {
    throw new Error('Сначала выберите фотографии.');
  }
  await uploadRequestPhotos(request, state.requestPhotoFiles);
  clearRequestPhotoPreview();
  state.selectedRequest = await api(`/requests/${encodeURIComponent(request.id)}`);
  void preloadPhotoThumbnails(state.selectedRequest);
  await loadRequests(state.requestCursor);
  setMessage('Фотографии добавлены к заявке.');
}

async function reopenRequest(form) {
  const request = state.selectedRequest;
  if (!request) throw new Error('Заявка не выбрана.');
  const comment = new FormData(form).get('comment');
  await api(`/requests/${encodeURIComponent(request.id)}/reopen`, {
    method: 'POST',
    body: { comment },
  });
  state.selectedRequest = await api(`/requests/${encodeURIComponent(request.id)}`);
  void preloadPhotoThumbnails(state.selectedRequest);
  await loadRequests(state.requestCursor);
  setMessage('Заявка возвращена в работу и назначена прежнему исполнителю.');
}

async function assignRequest(form) {
  const masterId = new FormData(form).get('masterId');
  const request = state.selectedRequest;
  await api(`/requests/${encodeURIComponent(request.id)}/assign`, {
    method: 'POST',
    body: { masterId, expectedVersion: request.version },
  });
  state.selectedRequest = await api(`/requests/${encodeURIComponent(request.id)}`);
  void preloadPhotoThumbnails(state.selectedRequest);
  await loadRequests(state.requestCursor);
  setMessage('Заявка назначена мастеру.');
}

async function assignSelf(id, expectedVersion) {
  await api(`/requests/${encodeURIComponent(id)}/assign`, {
    method: 'POST',
    body: { expectedVersion },
  });
  state.selectedRequest = null;
  state.tab = 'master-current';
  await loadMasterRequests('master-current');
  setMessage('Задача добавлена в текущие.');
}

async function completeRequest(form) {
  if (!state.completionPhotoFiles.length) {
    throw new Error('Выберите от 1 до 3 фотографий выполненной работы.');
  }
  const request = state.selectedRequest;
  const body = new FormData();
  state.completionPhotoFiles.forEach((file) => body.append('files', file));
  const comment = new FormData(form).get('comment');
  if (typeof comment === 'string' && comment.trim()) body.append('comment', comment.trim());
  await api(`/requests/${encodeURIComponent(request.id)}/photo-reports?expectedVersion=${request.version}`, {
    method: 'POST',
    body,
  });
  clearPhotoPreview();
  if (hasRole('master')) {
    state.selectedRequest = null;
    clearPhotoThumbnails();
    state.tab = 'master-history';
    await loadMasterRequests('master-history');
    setMessage('Задача завершена и добавлена в историю.');
  } else {
    state.selectedRequest = await api(`/requests/${encodeURIComponent(request.id)}`);
    void preloadPhotoThumbnails(state.selectedRequest);
    await loadRequests(state.requestCursor);
    setMessage('Фотоотчёт загружен, заявка завершена.');
  }
}

async function fetchPhoto(requestId, reportId, thumbnail = false) {
  const query = thumbnail ? '?thumbnail=true' : '';
  const path = `/requests/${encodeURIComponent(requestId)}/photo-reports/${encodeURIComponent(reportId)}/file${query}`;
  const send = (accessToken) => fetch(`${API_ROOT}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(120_000),
  });
  let response = await send(state.session.accessToken);
  if (response.status === 401 && state.session.refreshToken) {
    const refreshedSession = await api('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: state.session.refreshToken },
      authenticated: false,
    });
    state.session = refreshedSession;
    sessionStorage.setItem('maxops-web-session', JSON.stringify(refreshedSession));
    response = await send(refreshedSession.accessToken);
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error?.message || `Не удалось скачать фото (${response.status})`);
  }
  return response.blob();
}

async function downloadPhoto(requestId, reportId) {
  const blob = await fetchPhoto(requestId, reportId);
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `photo-report-${reportId}.webp`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

async function viewPhoto(requestId, reportId) {
  const blob = await fetchPhoto(requestId, reportId);
  if (state.photoModalUrl) URL.revokeObjectURL(state.photoModalUrl);
  state.photoModalUrl = URL.createObjectURL(blob);
  state.photoModalName = `Фотоотчёт ${reportId}`;
}

async function preloadPhotoThumbnails(request) {
  const generation = state.photoThumbnailGeneration;
  for (const photo of request.photoReports || []) {
    if (state.photoThumbnails[photo.id] || state.photoThumbnailErrors[photo.id]) continue;
    try {
      const blob = await fetchPhoto(request.id, photo.id, true);
      const objectUrl = URL.createObjectURL(blob);
      if (
        generation !== state.photoThumbnailGeneration
        || state.selectedRequest?.id !== request.id
      ) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      state.photoThumbnails[photo.id] = objectUrl;
    } catch (error) {
      state.photoThumbnailErrors[photo.id] = errorText(error);
    }
    if (state.selectedRequest?.id === request.id) render();
  }
}

async function deleteTenantRequest(requestId) {
  await api(`/requests/${encodeURIComponent(requestId)}`, { method: 'DELETE' });
  state.selectedRequest = null;
  clearPhotoThumbnails();
  await loadRequests();
  setMessage('Заявка удалена.');
}

function clearPhotoPreview() {
  state.completionPhotoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  state.completionPhotoPreviewUrls = [];
  state.completionPhotoFiles = [];
}

function clearRequestPhotoPreview() {
  state.requestPhotoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  state.requestPhotoPreviewUrls = [];
  state.requestPhotoFiles = [];
}

function removeSelectedPhoto(kind, index) {
  const isRequestPhoto = kind === 'request';
  const files = isRequestPhoto ? state.requestPhotoFiles : state.completionPhotoFiles;
  const previews = isRequestPhoto ? state.requestPhotoPreviewUrls : state.completionPhotoPreviewUrls;
  const [previewUrl] = previews.splice(index, 1);
  files.splice(index, 1);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
}

function clearPhotoThumbnails() {
  state.photoThumbnailGeneration += 1;
  Object.values(state.photoThumbnails).forEach((url) => URL.revokeObjectURL(url));
  state.photoThumbnails = {};
  state.photoThumbnailErrors = {};
}

function clearAccountData() {
  state.dashboard = null;
  state.tenants = [];
  state.categories = [];
  state.includeInactive = false;
  state.requests = [];
  state.requestCursor = null;
  state.requestNextCursor = null;
  state.requestFilters = {};
  state.selectedRequest = null;
  state.pendingRequest = null;
  clearPhotoPreview();
  clearRequestPhotoPreview();
  clearPhotoThumbnails();
  state.photoRetentionDays = 7;
}

function closePhotoModal() {
  if (state.photoModalUrl) URL.revokeObjectURL(state.photoModalUrl);
  state.photoModalUrl = null;
  state.photoModalName = '';
  render();
}

async function preparePhoto(file) {
  const supportedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const maxUploadBytes = 10 * 1024 * 1024;
  const targetBytes = 900 * 1024;
  const maxDimension = 1920;
  if (!supportedTypes.includes(file.type)) {
    throw new Error('Выберите изображение в формате JPEG, PNG или WebP.');
  }
  if (typeof createImageBitmap !== 'function') {
    if (file.size > maxUploadBytes) throw new Error('Размер фото превышает 10 МБ. Выберите изображение меньшего размера.');
    return file;
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (
      file.size <= targetBytes
      && Math.max(bitmap.width, bitmap.height) <= maxDimension
    ) return file;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Не удалось подготовить изображение на этом устройстве.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let bestBlob = null;
    for (const quality of [0.82, 0.74, 0.66, 0.58, 0.5]) {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob || blob.type !== 'image/webp') break;
      bestBlob = blob;
      if (blob.size <= targetBytes) break;
    }
    if (!bestBlob) {
      if (file.size > maxUploadBytes) throw new Error('Не удалось сжать фото. Выберите изображение меньшего размера.');
      return file;
    }
    if (bestBlob.size > maxUploadBytes) throw new Error('Фото после сжатия всё ещё превышает 10 МБ.');
    const name = file.name.replace(/\.[^.]+$/, '') || 'photo-report';
    return new File([bestBlob], `${name}.webp`, { type: 'image/webp', lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}

async function toggleReference(type, id, wasActive) {
  const endpoint = type === 'tenant' ? 'tenants' : 'categories';
  const result = await api(`/${endpoint}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { isActive: wasActive !== 'true' },
  });
  await loadReferences();
  setMessage(`${type === 'tenant' ? 'Магазин' : 'Категория'} ${result.isActive ? 'активирован(а)' : 'деактивирован(а)'}.`);
}

document.addEventListener('click', (event) => {
  if (event.target.classList?.contains('photo-modal')) {
    closePhotoModal();
    return;
  }
  if (event.target.classList?.contains('api-config-modal')) {
    state.apiSettingsOpen = false;
    render();
    return;
  }
  const tabButton = event.target.closest('[data-tab]');
  if (tabButton) {
    const { tab } = tabButton.dataset;
    if (tab && tab !== state.tab) {
      state.tab = tab;
      state.message = null;
      state.error = null;
      if (state.selectedRequest) clearRequestPhotoPreview();
      state.selectedRequest = null;
      clearPhotoPreview();
      clearPhotoThumbnails();
      if (hasRole('master')) {
        state.requests = [];
        state.requestNextCursor = null;
        state.requestCursor = null;
      }
      render();
      if (hasRole('master')) {
        perform(() => loadMasterRequests(tab));
      } else if (tab === 'dashboard' && hasRole('admin')) {
        perform(async () => { state.dashboard = await api('/dashboard/summary'); });
      } else if (tab === 'tenant-history' && hasRole('tenant')) {
        perform(loadRequests);
      } else if (tab === 'requests' && !state.requests.length) {
        perform(loadRequests);
      } else if (tab === 'references' && (!state.tenants.length || !state.categories.length)) {
        perform(loadReferences);
      }
    }
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) return;
  const { action, id } = actionButton.dataset;
  switch (action) {
    case 'clear-message':
      state.error = null;
      state.message = null;
      render();
      break;
    case 'open-api-settings':
      state.apiSettingsOpen = true;
      render();
      document.querySelector('#api-url')?.focus();
      break;
    case 'close-api-settings':
      state.apiSettingsOpen = false;
      render();
      break;
    case 'refresh-dashboard':
      perform(async () => { state.dashboard = await api('/dashboard/summary'); setMessage('Сводка обновлена.'); });
      break;
    case 'refresh-master-tasks':
      perform(async () => { await loadMasterRequests(state.tab); setMessage('Список обновлён.'); });
      break;
    case 'load-requests':
      perform(async () => { await loadRequests(); setMessage('Список заявок обновлён.'); });
      break;
    case 'next-requests':
      if (state.requestNextCursor) {
        perform(() => hasRole('master')
          ? loadMasterRequests(state.tab, state.requestNextCursor)
          : loadRequests(state.requestNextCursor));
      }
      break;
    case 'clear-request-filters':
      state.requestFilters = {};
      state.selectedRequest = null;
      render();
      perform(loadRequests);
      break;
    case 'open-request':
      perform(() => loadRequest(id));
      break;
    case 'open-master-task':
      perform(() => loadRequest(id));
      break;
    case 'open-tenant-request':
      perform(() => loadRequest(id));
      break;
    case 'close-request':
      clearPhotoPreview();
      clearRequestPhotoPreview();
      state.selectedRequest = null;
      clearPhotoThumbnails();
      render();
      break;
    case 'delete-request':
      if (window.confirm('Удалить эту новую заявку? Это действие нельзя отменить.')) {
        perform(() => deleteTenantRequest(id));
      }
      break;
    case 'assign-self':
      perform(() => assignSelf(id, Number(actionButton.dataset.version)));
      break;
    case 'view-photo':
      perform(async () => { await viewPhoto(actionButton.dataset.request, actionButton.dataset.report); });
      break;
    case 'download-photo':
      perform(() => downloadPhoto(actionButton.dataset.request, actionButton.dataset.report));
      break;
    case 'remove-request-photo':
      removeSelectedPhoto('request', Number(actionButton.dataset.index));
      render();
      break;
    case 'remove-completion-photo':
      removeSelectedPhoto('completion', Number(actionButton.dataset.index));
      render();
      break;
    case 'close-photo':
      closePhotoModal();
      break;
    case 'load-references':
      perform(async () => { await loadReferences(); setMessage('Справочники обновлены.'); });
      break;
    case 'toggle-tenant':
    case 'toggle-category':
      perform(() => toggleReference(action === 'toggle-tenant' ? 'tenant' : 'category', id, actionButton.dataset.active));
      break;
    case 'logout':
      perform(logout);
      break;
    case 'load-me':
      perform(async () => {
        const user = await api('/me');
        state.session.user = user;
        sessionStorage.setItem('maxops-web-session', JSON.stringify(state.session));
        setMessage('Профиль обновлён.');
      });
      break;
    default:
      break;
  }
});

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  if (form.id === 'server-form') {
    perform(() => connectServer(form));
    return;
  }
  if (form.id === 'login-form') {
    perform(() => login(form));
    return;
  }
  if (form.id === 'request-filter-form') {
    const formData = new FormData(form);
    const values = Object.fromEntries(formData);
    const statuses = formData.getAll('status');
    state.requestFilters = Object.fromEntries(
      Object.entries(values).filter(([key, value]) => key !== 'status' && value !== ''),
    );
    state.requestFilters.statuses = statuses;
    state.selectedRequest = null;
    perform(() => loadRequests());
    return;
  }
  if (form.id === 'create-request-form') {
    perform(() => submitRequest(form));
    return;
  }
  if (form.id === 'assign-form') {
    perform(() => assignRequest(form));
    return;
  }
  if (form.id === 'complete-form') {
    perform(() => completeRequest(form));
    return;
  }
  if (form.id === 'request-photos-form') {
    perform(() => addRequestPhotos(form));
    return;
  }
  if (form.id === 'reopen-request-form') {
    perform(() => reopenRequest(form));
    return;
  }
  if (form.id === 'photo-retention-form') {
    perform(async () => {
      const values = Object.fromEntries(new FormData(form));
      const result = await api('/settings/photo-retention', {
        method: 'PATCH',
        body: { photoRetentionDays: Number(values.photoRetentionDays) },
      });
      state.photoRetentionDays = result.photoRetentionDays;
      setMessage(`Срок хранения фото установлен: ${result.photoRetentionDays} дней.`);
    });
    return;
  }
  if (form.id === 'create-tenant-form') {
    perform(async () => {
      const values = Object.fromEntries(new FormData(form));
      await api('/tenants', { method: 'POST', body: values });
      await loadReferences();
      setMessage('Магазин создан.');
    });
    return;
  }
  if (form.id === 'create-category-form') {
    perform(async () => {
      const values = Object.fromEntries(new FormData(form));
      await api('/categories', { method: 'POST', body: values });
      await loadReferences();
      setMessage('Категория создана.');
    });
    return;
  }
  if (form.id.startsWith('update-tenant-')) {
    const tenantId = form.id.slice('update-tenant-'.length);
    perform(async () => {
      const values = Object.fromEntries(new FormData(form));
      await api(`/tenants/${encodeURIComponent(tenantId)}`, { method: 'PATCH', body: values });
      await loadReferences();
      setMessage('Данные магазина обновлены.');
    });
    return;
  }
  if (form.id.startsWith('update-category-')) {
    const categoryId = form.id.slice('update-category-'.length);
    perform(async () => {
      const values = Object.fromEntries(new FormData(form));
      await api(`/categories/${encodeURIComponent(categoryId)}`, { method: 'PATCH', body: values });
      await loadReferences();
      setMessage('Название категории обновлено.');
    });
    return;
  }
});

document.addEventListener('change', (event) => {
  const photoInputIds = ['create-photo-files', 'request-photo-files', 'completion-photo-files'];
  if (photoInputIds.includes(event.target.id)) {
    const files = Array.from(event.target.files || []);
    const isCompletion = event.target.id === 'completion-photo-files';
    if (files.length > 3) {
      setError(new Error('Можно выбрать не более 3 фотографий.'));
      render();
      return;
    }
    if (!files.length) return;
    if (isCompletion) clearPhotoPreview();
    else clearRequestPhotoPreview();
    state.busy = true;
    render();
    Promise.all(files.map(preparePhoto)).then((prepared) => {
      if (isCompletion) {
        state.completionPhotoFiles = prepared;
        state.completionPhotoPreviewUrls = prepared.map((file) => URL.createObjectURL(file));
      } else {
        state.requestPhotoFiles = prepared;
        state.requestPhotoPreviewUrls = prepared.map((file) => URL.createObjectURL(file));
      }
      const totalSize = prepared.reduce((sum, file) => sum + file.size, 0);
      setMessage(`Подготовлено фотографий: ${prepared.length} (${displaySize(totalSize)}).`);
    }).catch((error) => {
      setError(new Error(errorText(error)));
    }).finally(() => {
      state.busy = false;
      render();
    });
    return;
  }
  if (event.target.id === 'include-inactive') {
    state.includeInactive = event.target.checked;
    perform(loadReferences);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.photoModalUrl) closePhotoModal();
  if (event.key === 'Escape' && state.apiSettingsOpen) {
    state.apiSettingsOpen = false;
    render();
  }
});

async function initialize() {
  try {
    const configResponse = await fetch('/__config');
    const config = await configResponse.json();
    if (!configResponse.ok || typeof config.apiUrl !== 'string') {
      throw new Error(config.error || 'Не удалось прочитать адрес API.');
    }
    state.apiUrl = config.apiUrl;
    state.canChangeApi = Boolean(config.canChangeApi);
    render();
    await checkHealth(false);
    if (state.session?.accessToken) {
      try {
        state.session.user = await api('/me');
        sessionStorage.setItem('maxops-web-session', JSON.stringify(state.session));
      } catch (error) {
        if (error.status === 401 || !state.session) {
          state.session = null;
          sessionStorage.removeItem('maxops-web-session');
          setMessage('Сессия истекла или недействительна. Войдите снова.', 'info');
        } else {
          setError(new Error(errorText(error)));
        }
      }
      if (state.session) {
        if (state.session.user.role === 'tenant' && !['tenant-new', 'tenant-history'].includes(state.tab)) {
          state.tab = 'tenant-new';
        }
        try {
          await refreshCurrentData();
        } catch (error) {
          setError(new Error(errorText(error)));
        }
      }
    }
  } catch (error) {
    setError(new Error(`Не удалось запустить веб-панель: ${errorText(error)}`));
  }
  render();
}

initialize();
