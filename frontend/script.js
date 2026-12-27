console.log("🚀 Скрипт загружен!");

const API_URL = window.location.origin;
let currentRoomId = null;
let ws = null;
let reconnectAttempts = 0;
let pendingFileUrl = null;
let searchTimeout;

// ==========================================
// АВТОПЕРЕХОД ПОСЛЕ АНИМАЦИИ ЗЕМЛИ
// ==========================================
window.addEventListener('load', () => {
    const earthContainer = document.querySelector('.earth-container');
    if (earthContainer) {
        console.log("🌍 Анимация Земли запущена");
        setTimeout(() => earthContainer.classList.add('speed-up'), 3000);
        setTimeout(() => {
            console.log("🚀 Переход на страницу входа...");
            window.location.href = '/login';
        }, 6000);
    }
});

// ==========================================
// 🌍 ГЛОБАЛЬНЫЕ ФУНКЦИИ ДЛЯ ФАЙЛОВ
// ==========================================
window.handleFileSelect = async function(event) {
    console.log("🔥 handleFileSelect ВЫЗВАНА!");
    
    const file = event.target.files[0];
    if (!file) {
        console.log("❌ Файл не выбран");
        return;
    }

    console.log("📁 Файл:", file.name, "Размер:", file.size);

    if (file.size > 10 * 1024 * 1024) {
        alert("⚠️ Файл слишком большой! Максимум 10 МБ.");
        window.removeSelectedFile();
        return;
    }

    const filePreview = document.getElementById('file-preview');
    const filePreviewName = document.getElementById('file-preview-name');

    if (filePreviewName) filePreviewName.textContent = "⏳ Загрузка...";
    if (filePreview) filePreview.style.display = 'flex';

    const formData = new FormData();
    formData.append('file', file);

    try {
        const token = localStorage.getItem('token');
        console.log("📤 Отправка на сервер...");
        
        const response = await fetch(`${API_URL}/upload`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: formData
        });

        const data = await response.json();
        console.log("📥 Ответ сервера:", response.status, data);

        if (response.ok) {
            pendingFileUrl = data.file_url;
            if (filePreviewName) filePreviewName.textContent = `✅ ${file.name}`;
            console.log("✅ Файл загружен:", pendingFileUrl);
        } else {
            throw new Error(data.detail || 'Ошибка загрузки');
        }
    } catch (error) {
        console.error("❌ Ошибка:", error);
        alert("Не удалось загрузить файл: " + error.message);
        window.removeSelectedFile();
    }
}

window.removeSelectedFile = function() {
    pendingFileUrl = null;
    const fileInput = document.getElementById('file-input');
    const filePreview = document.getElementById('file-preview');
    if (fileInput) fileInput.value = '';
    if (filePreview) filePreview.style.display = 'none';
}

// ==========================================
// ГЛОБАЛЬНЫЕ ФУНКЦИИ
// ==========================================
window.showLogin = function() {
    window.location.href = '/login';
}

// 👇 ИСПРАВЛЕНО: Теперь отправляет файл!
window.sendMessage = function() {
    console.log("📤 Функция sendMessage вызвана");
    const input = document.getElementById('message-input');
    if (!input) {
        console.error("❌ Поле ввода не найдено!");
        return;
    }
    const text = input.value.trim();
    
    // Если нет ни текста, ни файла — не отправляем
    if (!text && !pendingFileUrl) {
        console.log("⚠️ Пустое сообщение и нет файла");
        return;
    }
    
    if (!ws) {
        console.error("❌ WebSocket не создан!");
        alert("⚠️ Соединение не установлено. Подождите...");
        return;
    }
    
    if (ws.readyState === WebSocket.CONNECTING) {
        console.warn("⏳ WebSocket подключается, ждём...");
        setTimeout(() => window.sendMessage(), 500);
        return;
    }
    
    if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) {
        console.error("❌ WebSocket закрыт!");
        alert("⚠️ Соединение разорвано. Переподключение...");
        joinRoom(currentRoomId || 0, "🌍 Глобальный чат", "Общайтесь со всеми");
        return;
    }
    
    if (ws.readyState !== WebSocket.OPEN) {
        console.error("❌ WebSocket в неизвестном состоянии:", ws.readyState);
        return;
    }
    
    // 👇 ДОБАВЛЕНО: file_url в payload!
    const payload = { 
        text: text, 
        username: localStorage.getItem('username') || "Аноним",
        file_url: pendingFileUrl  // 👈 ЭТА СТРОКА ДОЛЖНА БЫТЬ!
    };
    
    console.log("📤 Отправка:", payload);
    ws.send(JSON.stringify(payload));
    
    // Очищаем поле и убираем файл
    input.value = '';
    window.removeSelectedFile();
    input.focus();
}

window.openModal = function() {
    const modal = document.getElementById('create-room-modal');
    if (modal) modal.classList.add('active');
}

window.closeModal = function() {
    const modal = document.getElementById('create-room-modal');
    if (modal) modal.classList.remove('active');
}

window.logout = function() {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    window.location.href = '/login';
}

// ==========================================
// УДАЛЕНИЕ КОМНАТЫ
// ==========================================
let roomToDeleteId = null;

window.openDeleteModal = function(roomId, roomName) {
    roomToDeleteId = roomId;
    const nameElement = document.getElementById('delete-room-name');
    if (nameElement) nameElement.textContent = roomName;
    const modal = document.getElementById('delete-room-modal');
    if (modal) modal.classList.add('active');
}

window.closeDeleteModal = function() {
    roomToDeleteId = null;
    const modal = document.getElementById('delete-room-modal');
    if (modal) modal.classList.remove('active');
}

window.confirmDeleteRoom = async function() {
    if (!roomToDeleteId) return;
    const token = localStorage.getItem('token');
    
    try {
        const response = await fetch(`${API_URL}/rooms/${roomToDeleteId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (response.ok) {
            window.closeDeleteModal();
            if (currentRoomId === roomToDeleteId) {
                joinRoom(0, "🌍 Глобальный чат", "Общайтесь со всеми участниками платформы");
            }
            loadRooms();
        } else {
            const err = await response.json();
            alert(`Ошибка: ${err.detail || 'Не удалось удалить'}`);
        }
    } catch (error) {
        alert("Ошибка сети");
    }
}

document.addEventListener('click', (e) => {
    const deleteModal = document.getElementById('delete-room-modal');
    if (deleteModal && e.target === deleteModal) {
        window.closeDeleteModal();
    }
});

// ==========================================
// ОСНОВНАЯ ЛОГИКА
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    try {
        if (document.getElementById('messages-container')) {
            initAppChat();
        } else if (document.getElementById('login-form')) {
            initAuthPage();
        }
        
        // Привязываем фильтры
        const searchInput = document.getElementById('filter-search');
        const categorySelect = document.getElementById('filter-category');
        
        if (searchInput) {
            searchInput.addEventListener('input', () => {
                clearTimeout(searchTimeout);
                searchTimeout = setTimeout(loadRooms, 300);
            });
        }
        
        if (categorySelect) {
            categorySelect.addEventListener('change', loadRooms);
        }
    } catch (error) {
        console.error("❌ КРИТИЧЕСКАЯ ОШИБКА:", error);
    }
});

function initAppChat() {
    const token = localStorage.getItem('token');
    const username = localStorage.getItem('username');
    
    if (!token || !username) {
        window.location.href = '/login';
        return;
    }
    
    const usernameEl = document.getElementById('current-username');
    if (usernameEl) usernameEl.textContent = username;
    
    joinRoom(0, "🌍 Глобальный чат", "Общайтесь со всеми участниками платформы");
    loadRooms();
    setupChatEvents();
}

function initAuthPage() {
    window.switchTab = function(tab) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active-form'));
        
        const loginError = document.getElementById('login-error');
        const regError = document.getElementById('reg-error');
        if (loginError) loginError.textContent = '';
        if (regError) regError.textContent = '';

        if (tab === 'login') {
            document.querySelectorAll('.tab-btn')[0].classList.add('active');
            document.getElementById('login-form').classList.add('active-form');
        } else {
            document.querySelectorAll('.tab-btn')[1].classList.add('active');
            document.getElementById('register-form').classList.add('active-form');
        }
    };

    const registerForm = document.getElementById('register-form');
    if (registerForm) {
        registerForm.onsubmit = async (e) => {
            e.preventDefault();
            const username = document.getElementById('reg-username').value;
            const email = document.getElementById('reg-email').value;
            const password = document.getElementById('reg-password').value;
            const errorMsg = document.getElementById('reg-error');
            errorMsg.textContent = "Регистрация...";
            errorMsg.style.color = '#fbbf24';

            try {
                const response = await fetch(`${API_URL}/register`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, email, password })
                });
                const data = await response.json();
                if (response.ok) {
                    errorMsg.style.color = '#4ade80';
                    errorMsg.textContent = "✅ Успешно! Теперь войдите.";
                    setTimeout(() => window.switchTab('login'), 1500);
                } else {
                    errorMsg.style.color = '#ff6b6b';
                    errorMsg.textContent = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
                }
            } catch (error) {
                errorMsg.style.color = '#ff6b6b';
                errorMsg.textContent = "Ошибка сети.";
            }
        };
    }

    const loginForm = document.getElementById('login-form');
    if (loginForm) {
        loginForm.onsubmit = async (e) => {
            e.preventDefault();
            const username = document.getElementById('login-username').value;
            const password = document.getElementById('login-password').value;
            const errorMsg = document.getElementById('login-error');
            errorMsg.textContent = "Проверка данных...";

            try {
                const formData = new URLSearchParams();
                formData.append('username', username);
                formData.append('password', password);
                const response = await fetch(`${API_URL}/token`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: formData
                });
                const data = await response.json();
                if (response.ok) {
                    localStorage.setItem('token', data.access_token);
                    localStorage.setItem('username', username);
                    errorMsg.style.color = '#4ade80';
                    errorMsg.textContent = "✅ Вход выполнен!";
                    setTimeout(() => { window.location.href = '/app.html'; }, 1000);
                } else {
                    errorMsg.style.color = '#ff6b6b';
                    errorMsg.textContent = data.detail || "Неверный логин или пароль";
                }
            } catch (error) {
                errorMsg.style.color = '#ff6b6b';
                errorMsg.textContent = "Ошибка сети.";
            }
        };
    }
}

// 👇 ОСТАВЛЕНА ТОЛЬКО ОДНА ФУНКЦИЯ loadRooms (с фильтрами)
async function loadRooms() {
    const container = document.getElementById('rooms-list');
    if (!container) return;
    
    const searchInput = document.getElementById('filter-search');
    const categorySelect = document.getElementById('filter-category');
    
    const search = searchInput ? searchInput.value.trim() : '';
    const category = categorySelect ? categorySelect.value : 'all';
    
    const params = new URLSearchParams();
    if (search) params.append('search', search);
    if (category !== 'all') params.append('category', category);
    
    const url = `${API_URL}/rooms${params.toString() ? '?' + params.toString() : ''}`;
    
    try {
        container.innerHTML = '';
        const response = await fetch(url);
        const rooms = await response.json();
        
        if (!rooms || rooms.length === 0) {
            container.innerHTML = '<div class="loading-text">😕 Ничего не найдено</div>';
            return;
        }
        
        const currentUsername = localStorage.getItem('username');
        
        rooms.forEach(room => {
            const div = document.createElement('div');
            div.className = 'room-item';
            div.setAttribute('data-room-id', room.id);
            
            const isOwner = room.owner_username === currentUsername;
            const safeName = room.name.replace(/'/g, "\\'");
            
            div.innerHTML = `
                <div class="room-name">${room.name}</div>
                <div class="room-meta">${room.category}</div>
                ${isOwner ? `<button class="btn-delete-room" onclick="window.openDeleteModal(${room.id}, '${safeName}')">🗑️</button>` : ''}
            `;
            
            div.onclick = (e) => {
                if (e.target.classList.contains('btn-delete-room')) return;
                joinRoom(room.id, room.name, room.description);
            };
            
            container.appendChild(div);
        });
    } catch (error) {
        console.error("Ошибка загрузки комнат:", error);
    }
}

function joinRoom(roomId, roomName, roomDesc) {
    if (reconnectAttempts > 5) return;

    currentRoomId = roomId;
    document.getElementById('chat-room-name').textContent = `💬 ${roomName}`;
    document.getElementById('chat-room-desc').textContent = roomDesc || 'Нет описания';
    
    const container = document.getElementById('messages-container');
    container.innerHTML = '<div class="message system-message">🔄 Подключение...</div>';
    
    document.querySelectorAll('.room-item').forEach(item => item.classList.remove('active'));
    const globalBtn = document.querySelector('.global-chat-btn');
    if (globalBtn) globalBtn.classList.remove('active');
    
    if (roomId === 0) {
        if (globalBtn) globalBtn.classList.add('active');
    } else {
        const activeRoom = document.querySelector(`.room-item[data-room-id="${roomId}"]`);
        if (activeRoom) activeRoom.classList.add('active');
    }
    
    if (ws) {
        ws.onclose = null;
        ws.close();
    }
    
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/ws/${roomId}`);

    ws.onopen = () => {
        reconnectAttempts = 0;
        container.innerHTML = '<div class="message system-message">✅ Вы в чате</div>';
    };

    ws.onmessage = (event) => {
        try {
            displayMessage(JSON.parse(event.data));
        } catch (e) {
            console.error("Ошибка парсинга:", e);
        }
    };

    ws.onclose = () => {
        reconnectAttempts++;
        if (reconnectAttempts <= 5) {
            setTimeout(() => joinRoom(roomId, roomName, roomDesc), 2000);
        }
    };
}

// 👇 ИСПРАВЛЕНО: Теперь отображает файлы!
function displayMessage(data) {
    console.log("📨 displayMessage получило:", data); // 👈 ЛОГИРУЕМ ВСЁ, ЧТО ПРИХОДИТ
    
    const container = document.getElementById('messages-container');
    if (!container) return;
    
    const myUsername = localStorage.getItem('username');
    const isMine = data.username === myUsername;
    const isHistory = data.type === "history";
    
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${isMine ? 'outgoing' : 'incoming'}`;
    
    let timeStr;
    if (isHistory && data.created_at) {
        timeStr = new Date(data.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } else {
        timeStr = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    }
    
    let processedText = data.text || '';
    const emojiMap = {
        '😀': 'anim-pulse',
        '😂': 'anim-pulse',
        '😍': 'anim-pulse',
        '🔥': 'anim-spin',
        '🥰': 'anim-spin',
        '😎': 'anim-spin',
        '👎': 'anim-fly',
        '😢': 'anim-fly',
        '😡': 'anim-shake',
        '👍': 'anim-shake',
        '❤️': 'anim-wave',
        '🎉': 'anim-wave',
        '🤝': 'anim-pulse'
      };

    for (const [emoji, animClass] of Object.entries(emojiMap)) {
        if (processedText.includes(emoji)) {
            processedText = processedText.split(emoji).join(`<span class="animated-emoji ${animClass}">${emoji}</span>`);
        }
    }
    
    // 👇 ОБРАБОТКА ФАЙЛОВ (ИСПРАВЛЕНО!)
    let fileHtml = '';
    console.log("🔍 Проверяем file_url:", data.file_url); // 👈 ЛОГИРУЕМ
    
    if (data.file_url) {
        console.log("✅ file_url найден:", data.file_url);
        const fullUrl = data.file_url.startsWith('http') ? data.file_url : `${API_URL}${data.file_url}`;
        console.log("🔗 Полный URL:", fullUrl);
        
        // Проверяем, картинка ли это
        if (data.file_url.match(/\.(jpeg|jpg|gif|png|webp|svg)$/i)) {
            fileHtml = `<img src="${fullUrl}" class="msg-image" style="display:block; max-width:280px; max-height:300px; border-radius:10px; margin-top:8px;" onclick="window.open('${fullUrl}', '_blank')">`;
            console.log("🖼️ Создали img тег");
        } else {
            const fileName = data.file_url.split('/').pop();
            fileHtml = `<a href="${fullUrl}" target="_blank" class="msg-file-link" style="display:inline-flex; align-items:center; gap:8px; margin-top:8px; padding:10px 14px; background:rgba(74,144,226,0.15); border:1px solid rgba(74,144,226,0.4); border-radius:10px; color:#4a9eff; text-decoration:none;">📎 ${fileName}</a>`;
            console.log("📎 Создали ссылку на файл");
        }
    } else {
        console.log("❌ file_url отсутствует или пустой");
    }
    
    // Собираем HTML
    const textPart = processedText ? `<div>${processedText}</div>` : '';
    const filePart = fileHtml ? `<div>${fileHtml}</div>` : '';
    
    msgDiv.innerHTML = `
        ${!isMine ? `<span class="sender">${data.username || 'Аноним'}</span>` : ''}
        ${textPart}
        ${filePart}
        <div class="time">${timeStr}</div>
    `;
    
    container.appendChild(msgDiv);
    if (!isHistory) container.scrollTop = container.scrollHeight;
}

function setupChatEvents() {
    const sendBtn = document.querySelector('.btn-send');
    if (sendBtn) sendBtn.onclick = window.sendMessage;
    
    const input = document.getElementById('message-input');
    if (input) {
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') window.sendMessage();
        });
    }

    const form = document.getElementById('create-room-form');
    if (form) {
        form.onsubmit = async (e) => {
            e.preventDefault();
            const token = localStorage.getItem('token');
            const roomData = {
                name: document.getElementById('new-room-name').value,
                description: document.getElementById('new-room-desc').value,
                category: document.getElementById('new-room-category').value
            };

            try {
                const res = await fetch(`${API_URL}/rooms`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                    body: JSON.stringify(roomData)
                });
                if (res.ok) {
                    window.closeModal();
                    form.reset();
                    loadRooms();
                } else {
                    const err = await res.json();
                    alert(`Ошибка: ${err.detail}`);
                }
            } catch (err) {
                alert("Ошибка сети");
            }
        };
    }
    
    const logoutBtn = document.querySelector('.btn-logout');
    if (logoutBtn) logoutBtn.onclick = window.logout;
    
    const emojiBtn = document.getElementById('emoji-btn');
    const emojiPicker = document.getElementById('emoji-picker');
    if (emojiBtn && emojiPicker && input) {
        emojiBtn.onclick = (e) => {
            e.stopPropagation();
            emojiPicker.classList.toggle('active');
        };
        emojiPicker.querySelectorAll('span').forEach(emoji => {
            emoji.onclick = () => {
                input.value += emoji.textContent;
                input.focus();
                emojiPicker.classList.remove('active');
            };
        });
        document.addEventListener('click', (e) => {
            if (!emojiPicker.contains(e.target) && e.target !== emojiBtn) {
                emojiPicker.classList.remove('active');
            }
        });
    }
}
