// Support page: initialize only where the chat interface exists.
(() => {
    if (!document.getElementById('messagesList')) return;

//   1. Глобальные переменные и состояние
let isLoggedIn = false;
let currentUser = null;
let pendingAfterAuth = null;
let csrfToken = '';

// Share the Distro.space light/dark preference across pages.
const supportThemeButton = document.getElementById('themeToggle');
const supportThemeFavicon = document.getElementById('siteFavicon');
function applySupportTheme(theme) {
    const isDark = theme === 'dark';    const activeThemeLabel = isDark ? 'ТЁМНАЯ' : 'СВЕТЛАЯ';
    document.body.classList.toggle('dark-theme', isDark);
    if (supportThemeButton) {
        supportThemeButton.setAttribute('aria-pressed', String(isDark));
        supportThemeButton.setAttribute('aria-label', 'Тема: ' + activeThemeLabel);
        supportThemeButton.title = 'Тема: ' + activeThemeLabel;
        supportThemeButton.innerHTML = `<i class="fas fa-${isDark ? 'moon' : 'sun'}" aria-hidden="true"></i><span>${activeThemeLabel}</span>`;
    }
    const faviconHref = isDark ? supportThemeFavicon?.dataset.darkHref : supportThemeFavicon?.dataset.lightHref;
    if (faviconHref) supportThemeFavicon.href = faviconHref;
}
const savedSupportTheme = localStorage.getItem('theme');
const initialSupportTheme = savedSupportTheme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
applySupportTheme(initialSupportTheme);
supportThemeButton?.addEventListener('click', () => {
    const nextTheme = document.body.classList.contains('dark-theme') ? 'light' : 'dark';
    localStorage.setItem('theme', nextTheme);
    applySupportTheme(nextTheme);
});
window.addEventListener('storage', (event) => {
    if (event.key === 'theme') applySupportTheme(event.newValue || 'light');
});


// DOM элементы
const loginModal = document.getElementById('loginModal');
const registerModal = document.getElementById('registerModal');
const supportModal = document.getElementById('supportModal');
const loginBtn = document.getElementById('loginBtn');
const registerBtn = document.getElementById('registerBtn');
const logoutBtn = document.getElementById('logoutBtn');
const userNameSpan = document.getElementById('userNameDisplay');
const adminLink = document.getElementById('adminLink');
const dashboardLink = document.getElementById('dashboardLink');

const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const supportForm = document.getElementById('supportForm');

const heroSection = document.getElementById('heroSection');
const chatInterface = document.getElementById('chatInterface');
const faqSection = document.getElementById('faqSection');
const homeLink = document.getElementById('homeLink');
const chatLink = document.getElementById('chatLink');
const faqLink = document.getElementById('faqLink');
const footerFaqLink = document.getElementById('footerFaqLink');
const startChatHero = document.getElementById('startChatHero');
const learnMoreBtn = document.getElementById('learnMoreBtn');

const sendMsgBtn = document.getElementById('sendMsgBtn');
const userMessageInput = document.getElementById('userMessageInput');
const messagesList = document.getElementById('messagesList');
const quickActionsDiv = document.getElementById('quickActions');
const faqGrid = document.getElementById('faqGrid');
const apiStatusSpan = document.getElementById('apiStatusIndicator');
const checkApiBtn = document.getElementById('checkApiBtn');
const supportRequestBtn = document.getElementById('supportRequestBtn');

//   2. Базовые функции
function showNotification(message, type = 'error') {
    const existing = document.querySelector('.error-notification, .success-notification');
    if (existing) existing.remove();
    
    const div = document.createElement('div');
    div.className = type === 'error' ? 'error-notification' : 'success-notification';
    div.textContent = message;
    const mainContent = document.querySelector('.main-content');
    if (mainContent) {
        mainContent.insertBefore(div, mainContent.firstChild);
    } else {
        document.body.insertBefore(div, document.body.firstChild);
    }
    
    setTimeout(() => div.remove(), 4000);
}

function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

//   3. API вызовы
async function getCsrfToken() {
    const epoch = chatEpoch;
    const response = await fetch('/src/controlls/php/session_check.php', {
        credentials: 'same-origin',
        cache: 'no-store'
    });
    if (response.status === 401 && epoch === chatEpoch) hideAccountChat();
    if (!response.ok) throw new Error('Unable to get CSRF token');
    const session = await response.json();
    if (epoch !== chatEpoch) throw new Error('Account changed');
    csrfToken = typeof session.csrf_token === 'string' ? session.csrf_token : '';
    if (!csrfToken) throw new Error('CSRF token is unavailable');
    return csrfToken;
}

async function fetchAPI(url, options = {}) {
    const epoch = chatEpoch;
    try {
        const method = (options.method || 'GET').toUpperCase();
        const headers = {
            'Content-Type': 'application/json',
            ...(options.headers || {})
        };
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
            headers['X-CSRF-Token'] = await getCsrfToken();
            if (epoch !== chatEpoch) throw new Error('Account changed');
        }
        const response = await fetch(url, {
            ...options,
            headers,
            credentials: 'same-origin'
        });
        
        if (!response.ok) {
            if (response.status === 401 && epoch === chatEpoch) hideAccountChat();
            throw new Error('HTTP ' + response.status);
        }
        
        const text = await response.text();
        try {
            const result = JSON.parse(text);
            if (typeof result?.csrf_token === 'string') csrfToken = result.csrf_token;
            return result;
        } catch (e) {
            console.error('Ответ не JSON:', text.substring(0, 200));
            throw new Error('Неверный формат ответа');
        }
    } catch (error) {
        console.error('API Error:', error);
        return null;
    }
}

// History belongs to the authenticated account, never to browser storage.
let chatEpoch = 0;
let historyCursor = null;
let historyLoading = false;
let historyReady = false;
let messageSending = false;
const historyButton = document.createElement('button');
historyButton.type = 'button';
historyButton.className = 'quick-btn';
historyButton.textContent = 'Загрузить предыдущие сообщения';
historyButton.hidden = true;
messagesList.before(historyButton);
historyButton.addEventListener('click', () => loadChatHistory(historyCursor === null));

function clearPrivateChat() {
    chatEpoch++;
    historyCursor = null;
    historyLoading = false;
    historyReady = false;
    messageSending = false;
    historyButton.hidden = true;
    historyButton.disabled = false;
    messagesList.replaceChildren();
    userMessageInput.value = '';
    if (sendMsgBtn) sendMsgBtn.disabled = false;
}

function hideAccountChat() {
    clearPrivateChat();
    isLoggedIn = false;
    currentUser = null;
    csrfToken = '';
    loginBtn.classList.remove('hidden');
    if (registerBtn) registerBtn.classList.remove('hidden');
    logoutBtn.classList.add('hidden');
    userNameSpan.classList.add('hidden');
    userNameSpan.textContent = '';
    if (adminLink) adminLink.classList.add('hidden');
    if (dashboardLink) dashboardLink.classList.add('hidden');
    if (quickActionsDiv) quickActionsDiv.replaceChildren();
}

function historyMessage(text, bot) {
    const row = document.createElement('div');
    row.className = bot ? 'message bot-message' : 'message user-message';
    if (bot) {
        const avatar = document.createElement('div');
        avatar.className = 'avatar';
        avatar.textContent = 'Бот';
        row.appendChild(avatar);
    }
    const bubble = document.createElement('div');
    bubble.className = bot ? 'bubble bot-reply' : 'bubble';
    bubble.textContent = String(text ?? '');
    row.appendChild(bubble);
    return row;
}

async function loadChatHistory(initial = true) {
    if (!isLoggedIn) return;
    if (initial) clearPrivateChat();
    else if (historyLoading || messageSending) return;
    const epoch = chatEpoch;
    historyLoading = true;
    historyButton.disabled = true;
    if (sendMsgBtn) sendMsgBtn.disabled = true;
    try {
        const suffix = !initial && historyCursor ? '&before=' + encodeURIComponent(historyCursor) : '';
        const response = await fetch('/src/controlls/php/api.php?route=chat_history' + suffix, {
            credentials: 'same-origin', cache: 'no-store'
        });
        if (epoch !== chatEpoch || !isLoggedIn) return;
        if (response.status === 401) { hideAccountChat(); return; }
        if (!response.ok) throw new Error('История временно недоступна');
        const result = await response.json();
        if (epoch !== chatEpoch || !isLoggedIn) return;
        if (!result.success || !Array.isArray(result.messages)) throw new Error('Некорректный ответ истории');
        const fragment = document.createDocumentFragment();
        for (const item of result.messages) {
            fragment.append(historyMessage(item.message, false), historyMessage(item.bot_response, true));
        }
        const previousHeight = messagesList.scrollHeight;
        messagesList.prepend(fragment);
        messagesList.scrollTop = initial ? messagesList.scrollHeight : messagesList.scrollTop + messagesList.scrollHeight - previousHeight;
        historyReady = true;
        historyCursor = result.next_before;
        historyButton.textContent = 'Загрузить предыдущие сообщения';
        historyButton.hidden = historyCursor === null;
    } catch (error) {
        if (epoch !== chatEpoch) return;
        showNotification('Не удалось загрузить историю. Попробуйте ещё раз.');
        historyButton.textContent = 'Повторить загрузку истории';
        historyButton.hidden = false;
    } finally {
        if (epoch === chatEpoch) {
            historyLoading = false;
            historyButton.disabled = false;
            if (sendMsgBtn) sendMsgBtn.disabled = !historyReady;
        }
    }
}

//   4. Проверка сессии
async function checkSession() {
    const epoch = chatEpoch;
    try {
        const response = await fetch('/src/controlls/php/session_check.php', {
            credentials: 'same-origin', cache: 'no-store'
        });
        if (epoch !== chatEpoch) return;
        if (!response.ok) {
            if (response.status === 401) hideAccountChat();
            console.log('Сессия не активна');
            return;
        }
        const result = await response.json();
        if (epoch !== chatEpoch) return;
        csrfToken = typeof result.csrf_token === 'string' ? result.csrf_token : csrfToken;

        
        if (result.logged_in) {
            const changed = !isLoggedIn || currentUser?.id !== result.user_id;
            isLoggedIn = true;
            currentUser = { id: result.user_id, name: result.user_name, role: result.user_role };
            if (changed) updateUIAfterLogin();
            loadQuickActions();
        } else { hideAccountChat(); }
    } catch (e) {
        console.log('Ошибка проверки сессии:', e);
    }
}

//   5. Авторизация и регистрация
async function handleLogin(email, password) {
    try {
        const response = await fetchAPI('/src/controlls/php/auth.php?action=login', {
            method: 'POST',
            body: JSON.stringify({ email, password })
        });
        
        if (response && response.success) {
            isLoggedIn = true;
            currentUser = { id: response.user.id, name: response.user.name, role: response.user.role };
            updateUIAfterLogin();
            closeModal('loginModal');
            showNotification('Добро пожаловать!', 'success');
            loadQuickActions();
            const nextSection = pendingAfterAuth;
            pendingAfterAuth = null;
            if (nextSection === 'chat') showChatInterface();
        } else {
            showNotification(response?.message || 'Ошибка входа');
        }
    } catch (error) {
        showNotification('Ошибка соединения с сервером');
    }
}

async function handleRegister(name, email, password) {
    try {
        const response = await fetchAPI('/src/controlls/php/auth.php?action=register', {
            method: 'POST',
            body: JSON.stringify({ name, email, password })
        });
        
        if (response && response.success) {
            pendingAfterAuth = pendingAfterAuth || 'chat';
            showNotification('Регистрация успешна! Теперь войдите.', 'success');
            closeModal('registerModal');
            showModal('loginModal');
        } else {
            showNotification(response?.message || 'Ошибка регистрации');
        }
    } catch (error) {
        showNotification('Ошибка соединения с сервером');
    }
}

function updateUIAfterLogin() {
    loginBtn.classList.add('hidden');
    if (registerBtn) registerBtn.classList.add('hidden');
    logoutBtn.classList.remove('hidden');
    userNameSpan.classList.remove('hidden');
    userNameSpan.innerText = 'Привет, ' + (currentUser?.name || 'Пользователь');
    
    console.log('Роль пользователя:', currentUser?.role);
    
    // Показываем кнопки ТОЛЬКО если роль admin
    if (currentUser && currentUser.role === 'admin') {
        if (adminLink) {
            adminLink.classList.remove('hidden');
            console.log('Админ-панель показана');
        }
        if (dashboardLink) {
            dashboardLink.classList.remove('hidden');
            console.log('Дашборд показан');
        }
    } else {
        // Для не-админов скрываем
        if (adminLink) adminLink.classList.add('hidden');
        if (dashboardLink) dashboardLink.classList.add('hidden');
    }
    
    showChatInterface();
    loadChatHistory(true);
}

function logout() {
    fetchAPI('/src/controlls/php/auth.php?action=logout', { method: 'POST' })
        .then((result) => {
            if (!result?.success) return;
            hideAccountChat();
            heroSection.classList.add('hidden');
            chatInterface.classList.remove('hidden');
            faqSection.classList.add('hidden');
            showNotification('Вы вышли из системы', 'success');
        })
        .catch(() => {
            window.location.href = '/';
        });
}

//   6. Навигация
function scrollToSupportSection(section) {
    if (!section) return;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    window.requestAnimationFrame(() => section.scrollIntoView({ behavior, block: 'start' }));
}

function showHeroSection() {
    pendingAfterAuth = null;
    heroSection.classList.remove('hidden');
    chatInterface.classList.add('hidden');
    faqSection.classList.add('hidden');
    scrollToSupportSection(heroSection);
}

function showChatInterface() {
    if (!isLoggedIn) {
        pendingAfterAuth = 'chat';
        showNotification('Войдите, чтобы написать в чат');
        showModal('loginModal');
        return;
    }
    pendingAfterAuth = null;
    heroSection.classList.add('hidden');
    chatInterface.classList.remove('hidden');
    faqSection.classList.add('hidden');
    scrollToSupportSection(chatInterface);
}

function showFaqSection() {
    pendingAfterAuth = null;
    heroSection.classList.add('hidden');
    chatInterface.classList.add('hidden');
    faqSection.classList.remove('hidden');
    loadFaq();
    scrollToSupportSection(faqSection);
}

async function loadQuickActions() {
    if (!quickActionsDiv) return;
    
    // Показываем быстрые кнопки только авторизованным
    if (!isLoggedIn) {
        quickActionsDiv.innerHTML = '<p style="padding:10px; color:#666;">Войдите, чтобы видеть быстрые вопросы</p>';
        return;
    }
    
    try {
        const data = await fetchAPI('/src/controlls/php/api.php?route=knowledge_base');
        if (data && data.length && !data.error) {
            quickActionsDiv.innerHTML = '';
            data.slice(0, 5).forEach(rule => {
                const keywords = rule.keywords.split(',')[0];
                const btn = document.createElement('button');
                btn.className = 'quick-btn';
                btn.textContent = keywords;
                btn.dataset.question = keywords;
                btn.onclick = () => {
                    userMessageInput.value = keywords;
                    sendMessage();
                };
                quickActionsDiv.appendChild(btn);
            });
        }
    } catch (e) {
        console.error('Ошибка загрузки быстрых действий:', e);
    }
}

//   8. Загрузка FAQ
async function loadFaq() {
    if (!faqGrid) return;
    const fallbackFaq = [
        { question: 'Как выбрать первый дистрибутив?', answer: 'Оттолкнитесь от своих задач. Ubuntu и Linux Mint подойдут для первого знакомства, Debian — для стабильной основы. Сравните их в каталоге Distro.space.' },
        { question: 'Можно ли попробовать Linux без установки?', answer: 'Да. Многие дистрибутивы загружаются в Live-режим с USB-носителя. Проверьте совместимость оборудования и сделайте резервную копию важных данных.' },
        { question: 'Подойдёт ли Kali Linux для обычного использования?', answer: 'Kali создан для аудита безопасности и не является удобным выбором для первого Linux. Для повседневной работы лучше взять универсальный дистрибутив. Используйте инструменты аудита только с разрешения.' },
        { question: 'Где безопасно скачать образ Linux?', answer: 'Откройте официальный сайт выбранного проекта через каталог Distro.space. Избегайте зеркал и неофициальных источников.' }
    ];
    let data = await fetchAPI('/src/controlls/php/api.php?route=knowledge_base');
    if (!Array.isArray(data) || data.length === 0) data = fallbackFaq;
    faqGrid.innerHTML = '';
    data.forEach((rule) => {
        const item = document.createElement('article');
        item.className = 'faq-item';
        const question = document.createElement('h3');
        question.textContent = rule.question_pattern || (rule.keywords || '').split(',')[0] || '';
        const answer = document.createElement('p');
        const answerText = String(rule.answer_text || rule.answer || '');
        answer.textContent = answerText.length > 220 ? `${answerText.slice(0, 220)}...` : answerText;
        item.append(question, answer);
        faqGrid.appendChild(item);
    });
}

async function sendMessage() {
    if (!isLoggedIn) {
        showNotification('Войдите, чтобы отправить сообщение');
        showModal('loginModal');
        return;
    }
    if (!historyReady || historyLoading || messageSending || sendMsgBtn?.disabled) return;
    const epoch = chatEpoch;
    const message = userMessageInput.value.trim();
    if (!message) return;
    addUserMessage(message);
    userMessageInput.value = '';
    const typingMessage = addTypingIndicator();
    messageSending = true;
    historyButton.disabled = true;
    if (sendMsgBtn) sendMsgBtn.disabled = true;
    try {
        const response = await fetchAPI('/src/controlls/php/api.php?route=chat', {
            method: 'POST',
            body: JSON.stringify({ message })
        });
        if (epoch !== chatEpoch || !isLoggedIn) return;
        const reply = response && response.success
            ? response.bot_response
            : 'Произошла ошибка. Попробуйте позже.';
        await addBotMessage(reply, typingMessage);
    } catch (error) {
        if (epoch !== chatEpoch || !isLoggedIn) return;
        await addBotMessage('Ошибка соединения с сервером.', typingMessage);
    } finally {
        if (epoch === chatEpoch) {
            messageSending = false;
            historyButton.disabled = historyLoading;
            if (sendMsgBtn) sendMsgBtn.disabled = historyLoading;
        }
    }
}

function addUserMessage(text) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message user-message';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = String(text);
    msgDiv.appendChild(bubble);
    messagesList.appendChild(msgDiv);
    messagesList.scrollTop = messagesList.scrollHeight;
}

function addTypingIndicator() {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message bot-message bot-typing';
    msgDiv.innerHTML = '<div class="avatar"><i class="fas fa-robot" aria-hidden="true"></i></div><div class="bubble typing-bubble" role="status" aria-label="Бот печатает"><span class="typing-dots"><i></i><i></i><i></i></span><span>BOT TYPING</span></div>';
    messagesList.appendChild(msgDiv);
    messagesList.scrollTop = messagesList.scrollHeight;
    return msgDiv;
}

function addBotMessage(text, typingMessage = null) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message bot-message';
    msgDiv.innerHTML = '<div class="avatar"><i class="fas fa-robot" aria-hidden="true"></i></div>';
    const bubble = document.createElement('div');
    bubble.className = 'bubble bot-reply';
    const reply = String(text || '');
    bubble.setAttribute('aria-label', reply);
    bubble.setAttribute('aria-hidden', 'true');
    msgDiv.appendChild(bubble);
    if (typingMessage && typingMessage.parentNode) typingMessage.replaceWith(msgDiv);
    else messagesList.appendChild(msgDiv);
    const chars = Array.from(reply);
    let position = 0;
    const chunkSize = chars.length > 240 ? 3 : 1;
    const delay = chars.length > 240 ? 12 : 18;
    return new Promise((resolve) => {
        const reveal = () => {
            if (!msgDiv.isConnected) { resolve(); return; }
            position = Math.min(position + chunkSize, chars.length);
            bubble.textContent = chars.slice(0, position).join('');
            messagesList.scrollTop = messagesList.scrollHeight;
            if (position < chars.length) window.setTimeout(reveal, delay);
            else { bubble.removeAttribute('aria-hidden'); resolve(); }
        };
        reveal();
    });
}

async function checkApiStatus() {
    if (!apiStatusSpan) return;
    apiStatusSpan.innerHTML = 'Проверка...';
    try {
        const response = await fetch('/src/controlls/php/api.php?route=health', { method: 'GET' });
        if (response.ok) {
            const text = await response.text();
            try {
                const data = JSON.parse(text);
                apiStatusSpan.innerHTML = 'API онлайн';
            } catch (e) {
                apiStatusSpan.innerHTML = 'API ошибка';
            }
        } else {
            apiStatusSpan.innerHTML = 'API недоступен';
        }
    } catch (e) {
        apiStatusSpan.innerHTML = 'Ошибка соединения';
    }
}

//   11. Модальные окна
function showModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.style.display = 'flex';
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.style.display = 'none';
    if (modalId === 'loginModal' && !isLoggedIn) pendingAfterAuth = null;
    
    // Очистка ошибок
    const errors = modal ? modal.querySelectorAll('.error-message') : [];
    errors.forEach(err => err.innerText = '');
}

//   12. Обработка формы обратной связи
if (supportRequestBtn) {
    supportRequestBtn.onclick = () => {
        if (!isLoggedIn) {
            showNotification('Войдите чтобы отправить заявку');
            showModal('loginModal');
            return;
        }
        showModal('supportModal');
    };
}

if (supportForm) {
    supportForm.onsubmit = async (e) => {
        e.preventDefault();
        
        const subject = document.getElementById('supportSubject').value.trim();
        const message = document.getElementById('supportMessage').value.trim();
        
        // Валидация
        if (!subject) {
            document.getElementById('supportSubjectError').innerText = 'Введите тему';
            return;
        }
        if (!message) {
            document.getElementById('supportMessageError').innerText = 'Введите сообщение';
            return;
        }
        
        const fullMessage = `[${subject}]\n${message}`;
        
        try {
            const response = await fetchAPI('/src/controlls/php/api.php?route=requests', {
                method: 'POST',
                body: JSON.stringify({ message: fullMessage })
            });
            
            if (response && response.success) {
                showNotification('Заявка отправлена! Администратор свяжется с вами.', 'success');
                closeModal('supportModal');
                document.getElementById('supportSubject').value = '';
                document.getElementById('supportMessage').value = '';
            } else {
                showNotification('Ошибка отправки. Попробуйте позже.');
            }
        } catch (error) {
            showNotification('Ошибка соединения');
        }
    };
}

//   13. Закрытие модалок по клику на крестик
document.querySelectorAll('.close-modal').forEach(btn => {
    btn.onclick = () => {
        const modalId = btn.getAttribute('data-modal');
        if (modalId) closeModal(modalId);
    };
});

window.onclick = (e) => {
    if (e.target.classList && e.target.classList.contains('modal')) {
        closeModal(e.target.id);
    }
};

//   14. Инициализация
function init() {
    console.log('Инициализация приложения...');
    
    // Кнопки модалок
    if (loginBtn) loginBtn.onclick = () => showModal('loginModal');
    if (registerBtn) registerBtn.onclick = () => showModal('registerModal');
    if (logoutBtn) logoutBtn.onclick = logout;
    if (dashboardLink) dashboardLink.onclick = (e) => { e.preventDefault(); window.location.href = '/src/controlls/php/dashboard.php'; };
    
    // Навигация
    if (homeLink) homeLink.onclick = (e) => { e.preventDefault(); showHeroSection(); };
    if (chatLink) chatLink.onclick = (e) => { e.preventDefault(); showChatInterface(); };
    if (faqLink) faqLink.onclick = (e) => { e.preventDefault(); showFaqSection(); };
    if (footerFaqLink) footerFaqLink.onclick = (e) => { e.preventDefault(); showFaqSection(); };
    if (adminLink) adminLink.onclick = (e) => { e.preventDefault(); window.location.href = '/src/controlls/php/admin.php'; };
    if (startChatHero) startChatHero.onclick = showChatInterface;
    if (learnMoreBtn) learnMoreBtn.onclick = showFaqSection;
    
    // Чат
    if (sendMsgBtn) sendMsgBtn.onclick = sendMessage;
    if (userMessageInput) {
        userMessageInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') sendMessage();
        });
    }
    
    // Проверка API
    if (checkApiBtn) checkApiBtn.onclick = checkApiStatus;
    checkApiStatus();
    
    // Формы
    if (loginForm) {
        loginForm.onsubmit = (e) => {
            e.preventDefault();
            const email = document.getElementById('loginEmail')?.value || '';
            const password = document.getElementById('loginPassword')?.value || '';
            handleLogin(email, password);
        };
    }
    
    if (registerForm) {
        registerForm.onsubmit = (e) => {
            e.preventDefault();
            const name = document.getElementById('regName')?.value || '';
            const email = document.getElementById('regEmail')?.value || '';
            const password = document.getElementById('regPassword')?.value || '';
            handleRegister(name, email, password);
        };
    }
    
    // Проверка сессии
    checkSession();

}

// Запуск после загрузки DOM
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
console.log('adminLink найден:', adminLink);
console.log('dashboardLink найден:', dashboardLink);

//   15. Подсказки в чате
let allTips = [];

async function loadTips() {
    try {
        const data = await fetchAPI('/src/controlls/php/api.php?route=knowledge_base');
        if (data && data.length && !data.error) {
            allTips = data;
            
            // Первые 4 вопроса показываем в сетке
            const firstFour = allTips.slice(0, 4);
            const tipsGrid = document.getElementById('tipsGrid');
            const moreList = document.getElementById('moreTipsList');
            
            if (tipsGrid) {
                tipsGrid.innerHTML = '';
                firstFour.forEach(tip => {
                    const question = tip.question_pattern || tip.keywords.split(',')[0];
                    const btn = document.createElement('button');
                    btn.className = 'tip-btn';
                    btn.textContent = question;
                    btn.onclick = () => {
                        userMessageInput.value = question;
                        sendMessage();
                    };
                    tipsGrid.appendChild(btn);
                });
            }
            
            // Остальные вопросы в "Ещё"
            if (moreList) {
                moreList.innerHTML = '';
                const remaining = allTips.slice(4);
                remaining.forEach(tip => {
                    const question = tip.question_pattern || tip.keywords.split(',')[0];
                    const btn = document.createElement('button');
                    btn.className = 'tip-btn';
                    btn.style.width = '100%';
                    btn.style.marginBottom = '6px';
                    btn.textContent = question;
                    btn.onclick = () => {
                        userMessageInput.value = question;
                        sendMessage();
                    };
                    moreList.appendChild(btn);
                });
            }
        }
    } catch (e) {
        console.error('Ошибка загрузки подсказок:', e);
    }
}

// Кнопка "Ещё вопросы"
const showMoreBtn = document.getElementById('showMoreTipsBtn');
const moreTipsList = document.getElementById('moreTipsList');

if (showMoreBtn && moreTipsList) {
    showMoreBtn.onclick = () => {
        if (moreTipsList.classList.contains('hidden')) {
            moreTipsList.classList.remove('hidden');
            showMoreBtn.innerHTML = '<i class="fas fa-chevron-up"></i> Скрыть';
        } else {
            moreTipsList.classList.add('hidden');
            showMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> Ещё вопросы';
        }
    };
}

// Вызываем загрузку подсказок при входе
// Добавьте в функцию updateUIAfterLogin:
 loadTips();

window.addEventListener('pageshow', checkSession);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSession(); });
})();

// Admin page: theme, tabs, database and journal.
(() => {
    if (!document.body.classList.contains('admin-page')) return;

(() => {
    const button = document.getElementById('themeToggle');
    const favicon = document.getElementById('siteFavicon');
    const applyTheme = theme => {
        const dark = theme === 'dark';
        document.body.classList.toggle('dark-theme', dark);
        button.setAttribute('aria-pressed', String(dark));
        button.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
        button.innerHTML = `<i class="fas fa-${dark ? 'sun' : 'moon'}" aria-hidden="true"></i><span>${dark ? 'СВЕТЛАЯ' : 'ТЁМНАЯ'}</span>`;
        favicon.href = dark ? favicon.dataset.darkHref : favicon.dataset.lightHref;
    };
    const saved = localStorage.getItem('theme');
    applyTheme(saved || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    button.addEventListener('click', () => {
        const next = document.body.classList.contains('dark-theme') ? 'light' : 'dark';
        localStorage.setItem('theme', next);
        applyTheme(next);
    });
    window.addEventListener('storage', event => {
        if (event.key === 'theme') applyTheme(event.newValue || 'light');
    });
})();

document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    });
});

(() => {
    const apiUrl = '/src/controlls/php/api.php?route=admin_database';
    const tableSelect = document.getElementById('admdb-table');
    if (!tableSelect) return;
    const searchInput = document.getElementById('admdb-search');
    const filterSelect = document.getElementById('admdb-filter');
    const filterValueWrap = document.getElementById('admdb-filter-value-wrap');
    const filterValueInput = document.getElementById('admdb-filter-value');
    const limitSelect = document.getElementById('admdb-limit');
    const tableHead = document.getElementById('admdb-head');
    const tableBody = document.getElementById('admdb-body');
    const status = document.getElementById('admdb-status');
    const pageLabel = document.getElementById('admdb-page-label');
    const pageLabelBottom = document.getElementById('admdb-page-label-bottom');
    const previousButton = document.getElementById('admdb-previous');
    const nextButton = document.getElementById('admdb-next');
    const previousButtonBottom = document.getElementById('admdb-previous-bottom');
    const nextButtonBottom = document.getElementById('admdb-next-bottom');
    const detailView = document.getElementById('admdb-detail');
    const tableView = document.getElementById('admdb-table-view');
    const detailTitle = document.getElementById('admdb-detail-title');
    const detailBody = document.getElementById('admdb-detail-body');
    const closeDetail = document.getElementById('admdb-close-detail');
    const searchButton = document.getElementById('admdb-search-button');
    const applyFilterButton = document.getElementById('admdb-apply-filter');
    const resetButton = document.getElementById('admdb-reset');

    let tables = [];
    let selectedTable = null;
    let page = 1;
    let total = 0;
    let sort = 'id';
    let direction = 'DESC';
    let requestVersion = 0;
    let initialized = false;

    function setStatus(message, isError = false) {
        status.textContent = message;
        status.classList.toggle('is-error', isError);
    }

    async function request(params) {
        const url = new URL(apiUrl, window.location.origin);
        Object.entries(params).forEach(([key, value]) => {
            if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, value);
        });
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        let result;
        try { result = await response.json(); } catch (_) { throw new Error('Сервер вернул некорректный ответ.'); }
        if (!response.ok) throw new Error(result.error || 'Не удалось получить данные.');
        return result;
    }

    function selectedFilterMetadata() {
        return selectedTable?.filters.find(item => item.name === filterSelect.value) || null;
    }

    function renderFilterValue() {
        const metadata = selectedFilterMetadata();
        filterValueWrap.replaceChildren();
        if (!metadata) {
            filterValueWrap.hidden = true;
            return;
        }
        filterValueWrap.hidden = false;
        const caption = document.createElement('span');
        caption.textContent = 'Значение фильтра';
        filterValueWrap.append(caption);
        if (Array.isArray(metadata.values)) {
            const select = document.createElement('select');
            select.id = 'admdb-filter-value';
            select.className = 'admdb-control';
            const empty = document.createElement('option');
            empty.value = '';
            empty.textContent = 'Любое значение';
            select.append(empty);
            metadata.values.forEach(value => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = value;
                select.append(option);
            });
            filterValueWrap.append(select);
        } else {
            const input = document.createElement('input');
            input.id = 'admdb-filter-value';
            input.className = 'admdb-control';
            input.type = 'text';
            input.maxLength = 120;
            input.placeholder = 'Точное значение';
            filterValueWrap.append(input);
        }
    }

    async function loadTables() {
        setStatus('Загружаю список таблиц…');
        try {
            const result = await request({ mode: 'tables' });
            tables = result.tables;
            tableSelect.replaceChildren();
            tables.forEach(item => {
                const option = document.createElement('option');
                option.value = item.name;
                option.textContent = item.label;
                tableSelect.append(option);
            });
            selectedTable = tables[0] || null;
            if (!selectedTable) {
                setStatus('Нет доступных таблиц.');
                return;
            }
            tableSelect.value = selectedTable.name;
            configureFilters();
            await loadRows();
        } catch (error) {
            setStatus(error.message, true);
        }
    }

    function configureFilters() {
        filterSelect.replaceChildren();
        const empty = document.createElement('option');
        empty.value = '';
        empty.textContent = 'Без фильтра';
        filterSelect.append(empty);
        (selectedTable?.filters || []).forEach(item => {
            const option = document.createElement('option');
            option.value = item.name;
            option.textContent = item.label;
            filterSelect.append(option);
        });
        filterSelect.value = '';
        renderFilterValue();
    }

    async function loadRows() {
        if (!selectedTable) return;
        const version = ++requestVersion;
        detailView.hidden = true;
        tableView.hidden = false;
        setStatus('Загружаю записи…');
        const params = {
            mode: 'rows', table: selectedTable.name, page,
            limit: limitSelect.value, sort, direction,
            q: searchInput.value.trim(), filter: filterSelect.value,
            value: document.getElementById('admdb-filter-value')?.value || ''
        };
        try {
            const result = await request(params);
            if (version !== requestVersion) return;
            total = result.total;
            renderRows(result.columns, result.rows);
            const pages = Math.max(1, Math.ceil(total / result.limit));
            const pageSummary = `Страница ${page} из ${pages} · записей: ${total}`;
            pageLabel.textContent = pageSummary;
            pageLabelBottom.textContent = pageSummary;
            [previousButton, previousButtonBottom].forEach(button => button.disabled = page <= 1);
            [nextButton, nextButtonBottom].forEach(button => button.disabled = page >= pages);
            setStatus(total ? `Показаны записи ${((page - 1) * result.limit) + 1}–${Math.min(page * result.limit, total)}.` : 'Записей нет.');
        } catch (error) {
            if (version === requestVersion) setStatus(error.message, true);
        }
    }

    function renderRows(columns, rows) {
        tableHead.replaceChildren();
        tableBody.replaceChildren();
        const headerRow = document.createElement('tr');
        columns.forEach(column => {
            const th = document.createElement('th');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'admdb-sort';
            const columnInfo = selectedTable.columns.find(item => item.name === column);
            button.textContent = columnInfo?.label || column;
            button.setAttribute('aria-label', `Сортировать по полю ${column}`);
            if (selectedTable.sort?.includes(column)) {
                button.textContent += sort === column ? (direction === 'ASC' ? ' ▲' : ' ▼') : ' ↕';
                button.addEventListener('click', () => {
                    if (sort === column) direction = direction === 'ASC' ? 'DESC' : 'ASC';
                    else { sort = column; direction = 'ASC'; }
                    page = 1;
                    loadRows();
                });
            } else {
                button.disabled = true;
            }
            th.append(button);
            headerRow.append(th);
        });
        const actionHeading = document.createElement('th');
        actionHeading.textContent = 'Действие';
        headerRow.append(actionHeading);
        tableHead.append(headerRow);

        if (!rows.length) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = columns.length + 1;
            td.className = 'admdb-empty';
            td.textContent = 'Нет записей по заданным условиям.';
            tr.append(td);
            tableBody.append(tr);
            return;
        }
        rows.forEach(row => {
            const tr = document.createElement('tr');
            columns.forEach(column => {
                const td = document.createElement('td');
                const value = row[column];
                const text = value === null || value === undefined ? '—' : String(value);
                td.textContent = text.length > 220 ? `${text.slice(0, 220)}…` : text;
                if (text.length > 220) td.title = text;
                if (['message', 'bot_response', 'admin_response', 'answer_text', 'details'].includes(column)) td.classList.add('admdb-long-value');
                tr.append(td);
            });
            const actionCell = document.createElement('td');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'admdb-view';
            button.textContent = 'Просмотр';
            button.addEventListener('click', () => openRecord(row.id));
            actionCell.append(button);
            tr.append(actionCell);
            tableBody.append(tr);
        });
    }

    async function openRecord(id) {
        const version = ++requestVersion;
        setStatus('Загружаю запись…');
        try {
            const result = await request({ mode: 'record', table: selectedTable.name, id });
            if (version !== requestVersion) return;
            detailBody.replaceChildren();
            result.record.forEach(field => {
                const wrapper = document.createElement('div');
                wrapper.className = 'admdb-detail-field';
                const name = document.createElement('dt');
                name.textContent = field.label;
                const value = document.createElement('dd');
                value.textContent = field.value === null ? '—' : String(field.value);
                wrapper.append(name, value);
                detailBody.append(wrapper);
            });
            detailTitle.textContent = `${selectedTable.label} · ID ${id}`;
            tableView.hidden = true;
            detailView.hidden = false;
            setStatus('');
        } catch (error) {
            if (version === requestVersion) setStatus(error.message, true);
        }
    }

    function openDatabaseTab() {
        if (!initialized) {
            initialized = true;
            loadTables();
        }
    }

    document.querySelector('[data-tab="database"]')?.addEventListener('click', openDatabaseTab);
    tableSelect.addEventListener('change', () => {
        selectedTable = tables.find(item => item.name === tableSelect.value) || null;
        sort = 'id';
        direction = 'DESC';
        page = 1;
        configureFilters();
        loadRows();
    });
    filterSelect.addEventListener('change', renderFilterValue);
    searchButton.addEventListener('click', () => { page = 1; loadRows(); });
    searchInput.addEventListener('keydown', event => { if (event.key === 'Enter') { page = 1; loadRows(); } });
    applyFilterButton.addEventListener('click', () => { page = 1; loadRows(); });
    limitSelect.addEventListener('change', () => { page = 1; loadRows(); });
    [previousButton, previousButtonBottom].forEach(button => button.addEventListener('click', () => { if (page > 1) { page--; loadRows(); } }));
    [nextButton, nextButtonBottom].forEach(button => button.addEventListener('click', () => { page++; loadRows(); }));
    closeDetail.addEventListener('click', () => { requestVersion++; detailView.hidden = true; tableView.hidden = false; setStatus(''); });
    resetButton.addEventListener('click', () => {
        searchInput.value = '';
        filterSelect.value = '';
        renderFilterValue();
        page = 1;
        loadRows();
    });
})();

(() => {
    const root = document.getElementById('tab-logs');
    if (!root) return;
    const status = document.getElementById('journal-status');
    const loginRows = document.getElementById('journal-login-rows');
    const chats = document.getElementById('journal-chats');
    const listMore = document.getElementById('journal-list-more');
    const chatView = document.getElementById('journal-chat-view');
    const chatTitle = document.getElementById('journal-chat-title');
    const messages = document.getElementById('journal-messages');
    const messagesMore = document.getElementById('journal-messages-more');
    const refresh = document.getElementById('journal-refresh');
    const tabs = [...root.querySelectorAll('[data-journal-tab]')];
    let mode = 'logins';
    let listCursor = null;
    let messageCursor = null;
    let selectedUser = null;
    let history = [];
    let version = 0;
    let initialized = false;
    let loading = false;
    let locked = false;

    function setStatus(text, error = false) {
        status.textContent = text;
        status.classList.toggle('is-error', error);
    }

    function clearPrivateData() {
        loginRows.replaceChildren();
        chats.replaceChildren();
        messages.replaceChildren();
        chatTitle.textContent = '';
        history = [];
        selectedUser = null;
        listCursor = messageCursor = null;
        listMore.hidden = messagesMore.hidden = chatView.hidden = true;
    }

    function setLoading(value) {
        loading = value;
        root.setAttribute('aria-busy', String(value));
        listMore.disabled = messagesMore.disabled = refresh.disabled = value || locked;
    }

    async function request(params) {
        const url = new URL('/src/controlls/php/admin_journal.php', window.location.origin);
        Object.entries(params).forEach(([key, value]) => {
            if (value !== null) url.searchParams.set(key, value);
        });
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (response.status === 401 || response.status === 403) {
            locked = true;
            version++;
            clearPrivateData();
            setLoading(false);
            setStatus('Доступ к журналу завершён. Войдите в аккаунт администратора и обновите страницу.', true);
            throw new Error('ACCESS_ENDED');
        }
        if (!response.ok) throw new Error('Журнал временно недоступен. Повторите загрузку.');
        return response.json();
    }

    function displayTime(value) {
        // Database wall-clock time, just as in the other admin tables; no assumed zone.
        return String(value || '').replace('T', ' ');
    }

    function cell(row, text) {
        const td = document.createElement('td');
        td.textContent = String(text ?? '—');
        row.append(td);
    }

    function renderLogins(rows) {
        for (const item of rows) {
            const row = document.createElement('tr');
            cell(row, item.id);
            cell(row, item.user_name ?? 'Удалённый пользователь');
            cell(row, item.user_id);
            cell(row, displayTime(item.created_at));
            loginRows.append(row);
        }
    }

    function renderChats(rows) {
        for (const item of rows) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'journal-chat-card';
            const name = document.createElement('strong');
            name.textContent = item.user_name;
            const meta = document.createElement('span');
            meta.className = 'journal-meta';
            meta.textContent = `ID ${item.user_id} · ${displayTime(item.last_activity)}`;
            const preview = document.createElement('span');
            preview.className = 'journal-preview';
            const text = Array.from(String(item.last_message ?? ''));
            preview.textContent = text.slice(0, 160).join('') + (text.length > 160 ? '…' : '');
            button.append(name, meta, preview);
            button.addEventListener('click', () => openChat(item.user_id));
            chats.append(button);
        }
    }

    function activateList(nextMode) {
        mode = nextMode;
        tabs.forEach(tab => {
            const active = tab.dataset.journalTab === mode;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
        });
        document.getElementById('journal-logins-panel').hidden = mode !== 'logins';
        document.getElementById('journal-chats-panel').hidden = mode !== 'chats';
        chatView.hidden = true;
    }

    async function loadList(nextMode = mode, append = false) {
        if (locked || (append && loading)) return;
        const current = ++version;
        activateList(nextMode);
        selectedUser = null;
        history = [];
        messages.replaceChildren();
        chatTitle.textContent = '';
        if (!append) {
            listCursor = null;
            loginRows.replaceChildren();
            chats.replaceChildren();
            listMore.hidden = true;
        }
        setLoading(true);
        setStatus('Загружаю…');
        try {
            const result = await request({ mode, before: append ? listCursor : null });
            if (current !== version || locked) return;
            const rows = result[mode];
            if (!Array.isArray(rows)) throw new Error('Некорректный ответ журнала.');
            if (mode === 'logins') renderLogins(rows);
            else renderChats(rows);
            listCursor = result.next_before;
            listMore.hidden = listCursor === null;
            const empty = mode === 'logins' ? !loginRows.children.length : !chats.children.length;
            setStatus(empty ? (mode === 'logins' ? 'Входов за последние 30 дней нет.' : 'Чатов за последние 30 дней нет.') : '');
        } catch (error) {
            if (current === version && !locked) setStatus(error.message, true);
        } finally {
            if (current === version) setLoading(false);
        }
    }

    function renderMessages() {
        messages.replaceChildren();
        let day = null;
        for (const item of history) {
            const stamp = displayTime(item.created_at);
            const nextDay = stamp.slice(0, 10);
            if (nextDay !== day) {
                const separator = document.createElement('div');
                separator.className = 'journal-date';
                separator.textContent = nextDay;
                messages.append(separator);
                day = nextDay;
            }
            for (const [bot, text] of [[false, item.message], [true, item.bot_response]]) {
                const row = document.createElement('div');
                row.className = bot ? 'message bot-message' : 'message user-message';
                const bubble = document.createElement('div');
                bubble.className = bot ? 'bubble bot-reply' : 'bubble';
                const label = document.createElement('strong');
                label.className = 'journal-message-author';
                label.textContent = bot ? 'Бот' : chatTitle.textContent;
                const content = document.createElement('div');
                content.textContent = String(text ?? '');
                const time = document.createElement('span');
                time.className = 'journal-message-time';
                time.textContent = stamp;
                bubble.append(label, content, time);
                row.append(bubble);
                messages.append(row);
            }
        }
    }

    async function openChat(userId, append = false) {
        if (locked || (append && loading)) return;
        const current = ++version;
        selectedUser = userId;
        chatView.hidden = false;
        document.getElementById('journal-chats-panel').hidden = true;
        listMore.hidden = true;
        if (!append) {
            history = [];
            messageCursor = null;
            messages.replaceChildren();
            chatTitle.textContent = 'Чат';
            messagesMore.hidden = true;
        }
        setLoading(true);
        setStatus('Загружаю переписку…');
        try {
            const result = await request({ mode: 'messages', user_id: userId, before: append ? messageCursor : null });
            if (current !== version || locked) return;
            if (!result.user || !Array.isArray(result.messages)) throw new Error('Некорректный ответ чата.');
            chatTitle.textContent = `${result.user.name} · ID ${result.user.id}`;
            const previousHeight = messages.scrollHeight;
            const previousTop = messages.scrollTop;
            const merged = new Map([...result.messages, ...history].map(item => [Number(item.id), item]));
            history = [...merged.values()].sort((a, b) => Number(a.id) - Number(b.id));
            renderMessages();
            messages.scrollTop = append ? previousTop + messages.scrollHeight - previousHeight : messages.scrollHeight;
            messageCursor = result.next_before;
            messagesMore.hidden = messageCursor === null;
            setStatus(history.length ? '' : 'За последние 30 дней сообщений нет.');
            if (!append) chatTitle.focus();
        } catch (error) {
            if (current === version && !locked) setStatus(error.message, true);
        } finally {
            if (current === version) setLoading(false);
        }
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => loadList(tab.dataset.journalTab));
        tab.addEventListener('keydown', event => {
            let next;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault();
            tabs[next].focus();
            loadList(tabs[next].dataset.journalTab);
        });
    });
    document.querySelector('[data-tab="logs"]')?.addEventListener('click', () => {
        initialized = true;
        loadList(mode);
    });
    listMore.addEventListener('click', () => loadList(mode, true));
    messagesMore.addEventListener('click', () => openChat(selectedUser, true));
    document.getElementById('journal-back').addEventListener('click', () => loadList('chats'));
    refresh.addEventListener('click', () => selectedUser === null ? loadList(mode) : openChat(selectedUser));
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            version++;
            clearPrivateData();
            setLoading(false);
        } else if (initialized && root.classList.contains('active')) loadList(mode);
    });
    window.addEventListener('pagehide', () => { version++; clearPrivateData(); });
    window.addEventListener('pageshow', event => {
        if (event.persisted && initialized && root.classList.contains('active')) loadList(mode);
    });
})();
})();