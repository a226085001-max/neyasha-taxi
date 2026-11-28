/* ==========================================================
   ФАЙЛ: passenger.js
   НАЗНАЧЕНИЕ: Клиентская часть пассажира (Яндекс-логика)
   - Создание заказа
   - Режим ожидания с офферами (Аукцион)
   ========================================================== */

if (typeof escapeHtml !== 'function') {
    window.escapeHtml = function (str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };
}
if (typeof currentClass === 'undefined') { var currentClass = 'econom'; }
if (typeof currentPaymentMethod === 'undefined') { var currentPaymentMethod = 'cash'; }

/** @type {'home'|'route'|'order'|'orders'|'waiting'} */
var passengerSheetStep = 'home';
var addressSuggestTimer = null;
var addressSuggestTarget = null;
var routeSheetExpanded = false;
var hideRecentAfterPick = false;

var PASSENGER_ACTIVE_STATUSES = ['active', 'offered', 'taken', 'arrived', 'in_progress'];
var RECENT_ADDR_KEY = 'passenger_recent_addresses';

var CLASS_META = {
    econom:      { emoji: '🚕', name: 'Эконом' },
    comfort:     { emoji: '🚗', name: 'Комфорт' },
    comfortplus: { emoji: '⭐', name: 'Комфорт+' },
    intercity:   { emoji: '🌍', name: 'Межгород' }
};

// ===== ИНИЦИАЛИЗАЦИЯ =====
function initPassengerInterface() {
    window.passengerFromManual = false;
    window._passengerCityManual = false;
    window.passengerToLat = null;
    window.passengerToLon = null;
    window.passengerToAddress = null;
    window.passengerFromAddress = null;
    window.passengerRouteMeta = null;
    window._passengerRecentList = null;

    showPassengerInterface();
    refreshUserData();
    stylePassengerGreeting();
    setTimeout(function () { updatePassengerButtons(currentPassengerView); }, 100);
    initPassengerSheetSwipe();
}

function stylePassengerGreeting() {
    var box = document.querySelector('.passenger-greeting');
    if (!box) return;
    var name = (currentUser && currentUser.name) ? currentUser.name : '';
    var nameSpan = document.getElementById('passengerGreetingName');
    if (nameSpan) nameSpan.textContent = name;

    if (box.classList.contains('passenger-brand')) {
        if (nameSpan) nameSpan.textContent = name;
        return;
    }
    box.classList.add('passenger-brand');
    box.innerHTML =
        '<span class="passenger-brand-logo" aria-hidden="true"></span>' +
        '<span class="passenger-brand-text">Привет, <strong id="passengerGreetingName">' +
        escapeHtml(name) + '</strong></span>';
}

function showPassengerInterface() {
    hideAllPages();
    document.getElementById('passengerPage').classList.add('active');
    document.getElementById('navMain').classList.add('active');

    if (!passengerMap) {
        initPassengerMap();
    } else {
        setTimeout(function () {
            if (passengerMap) passengerMap.invalidateSize();
        }, 200);
    }

    if (typeof refreshPassengerCityFromGps === 'function') {
        refreshPassengerCityFromGps();
    }

    showPassengerView('create');
    if (typeof openPassengerStartView === 'function') {
        openPassengerStartView();
    }

    if (refreshOrdersInterval) clearInterval(refreshOrdersInterval);
    refreshOrdersInterval = setInterval(function () {
        if (currentPassengerView === 'orders') loadPassengerOrders();
    }, 5000);
}

async function passengerHasActiveOrder() {
    if (!currentUser || !currentUser.id) return false;
    if (typeof apiGetOrders !== 'function') return false;
    try {
        var data = await apiGetOrders();
        if (!data || !data.orders) return false;
        return data.orders.some(function (o) {
            return o.userId === currentUser.id &&
                PASSENGER_ACTIVE_STATUSES.indexOf(o.status) !== -1;
        });
    } catch (e) {
        console.error('passengerHasActiveOrder', e);
        return false;
    }
}

async function openPassengerStartView() {
    try {
        var data = await apiGetOrders();
        // Ищем активный заказ, который ждет водителя
        var active = (data.orders || []).find(function(o) {
            return o.userId === currentUser.id && (o.status === 'active' || o.status === 'offered');
        });
        
        if (active) {
            window.currentOrderId = active.id;
            passengerSheetStep = 'waiting';
            renderPassengerSheet(document.getElementById('passengerContainer'));
            setSheetHeight('expanded');
            
            if (active.offers && active.offers.length > 0) {
                renderOffersIntoSheet(active.offers, active.id);
            }
        }
    } catch (e) {
        console.error('openPassengerStartView', e);
    }
}

function updatePassengerButtons(view) {
    var createBtn = document.getElementById('passengerCreateBtn');
    var ordersBtn = document.getElementById('passengerOrdersBtn');
    if (!createBtn || !ordersBtn) return;
    if (view === 'create') {
        createBtn.className = 'btn btn-primary';
        ordersBtn.className = 'btn btn-secondary';
    } else {
        createBtn.className = 'btn btn-secondary';
        ordersBtn.className = 'btn btn-primary';
    }
}

function showPassengerView(view) {
    currentPassengerView = view;
    var container = document.getElementById('passengerContainer');
    if (!container) return;

    if (view === 'create') {
        routeSheetExpanded = false;
        hideRecentAfterPick = false;
        passengerSheetStep = 'home';
        renderPassengerSheet(container);
        setSheetHeight('mid');
    } else {
        passengerSheetStep = 'orders';
        lastPassengerOrdersHash = '';
        container.innerHTML = '<div class="empty-state">Загрузка...</div>';
        loadPassengerOrders();
        setSheetHeight('expanded');
    }
    updatePassengerButtons(view);
}

function renderPassengerSheet(container) {
    if (passengerSheetStep === 'home') {
        renderHomeStep(container);
    } else if (passengerSheetStep === 'route') {
        renderRouteStep(container);
    } else if (passengerSheetStep === 'order') {
        renderOrderStep(container);
    } else if (passengerSheetStep === 'waiting') {
        renderWaitingStep(container);
    }
}

// ----- ЭКРАН 1: одно поле «Куда едем?» -----
function renderHomeStep(container) {
    hidePassengerTopGreeting(true);
    var name = (currentUser && currentUser.name) ? currentUser.name : '';
    var greet = name ? ('Привет, ' + name + '!') : 'Привет!';

    container.innerHTML =
        '<div class="sheet-brand-row" style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">' +
        '  <img class="sheet-brand-logo" id="sheetBrandLogo" src="/icons/ny_icon_96.png" alt=""' +
        '       width="40" height="40"' +
        '       style="width:40px;height:40px;border-radius:50%;object-fit:cover;flex-shrink:0;background:#111;border:2px solid #ffd700;"' +
        '       onerror="this.onerror=null;this.src=\'/icons/ny_icon_72.png\';">' +
        '  <div class="sheet-brand-text" style="font-size:20px;font-weight:800;line-height:1.2;">' + escapeHtml(greet) + '</div>' +
        '</div>' +
        '<button type="button" class="yandex-where-btn" onclick="expandRouteSheet()">' +
        '<span class="yandex-where-label">Куда едем?</span>' +
        '<span class="yandex-where-arrow">→</span>' +
        '</button>' +
        '<div id="homeRecentWrap"><div class="empty-state" style="padding:12px;font-size:13px;">Загрузка адресов...</div></div>';
    setSheetHeight('mid');
    fillHomeRecentList();
}

function hidePassengerTopGreeting(hide) {
    var el = document.querySelector('.passenger-greeting');
    if (el) el.style.display = hide ? 'none' : '';
    var overlay = document.querySelector('.passenger-top-overlay');
    if (overlay && hide) {
        overlay.style.pointerEvents = 'none';
    }
}

async function fillHomeRecentList() {
    var wrap = document.getElementById('homeRecentWrap');
    if (!wrap) return;

    var recent = await buildRecentAddresses();
    window._passengerRecentList = recent;

    if (!recent.length) {
        wrap.innerHTML = '';
        setSheetHeight('mid');
        return;
    }

    wrap.innerHTML = '<div class="recent-list">' + recent.map(function (item, i) {
        var title = item.to || item.label || '';
        var sub = item.city || item.from || '';
        return '<div class="recent-item" onclick="pickRecentAddress(' + i + ')">' +
            '<span class="recent-pin">📍</span>' +
            '<span class="recent-text"><strong>' + escapeHtml(title) + '</strong>' +
            (sub ? '<small>' + escapeHtml(sub) + '</small>' : '') +
            '</span></div>';
    }).join('') + '</div>';

    setSheetHeight(recent.length > 3 ? 'expanded' : 'mid');
}

async function buildRecentAddresses() {
    var map = {};
    var list = [];

    function add(to, from, city) {
        if (!to || !String(to).trim()) return;
        var key = String(to).trim().toLowerCase();
        if (map[key]) return;
        map[key] = true;
        list.push({ to: String(to).trim(), from: from || '', city: city || '', label: String(to).trim() });
    }

    getRecentAddresses().forEach(function (item) {
        add(item.to || item.label, item.from, item.city);
    });

    try {
        if (currentUser && currentUser.id && typeof apiGetOrders === 'function') {
            var data = await apiGetOrders();
            var orders = (data && data.orders) ? data.orders : [];
            orders.slice().reverse().forEach(function (o) {
                if (o.userId !== currentUser.id) return;
                if (!o.to) return;
                if (/городской округ|муниципальный район|сельское поселение/i.test(o.to)) return;
                add(o.to, o.from, o.city);
            });
        }
    } catch (e) {
        console.error('buildRecentAddresses', e);
    }

    return list.slice(0, 5);
}

function expandRouteSheet() {
    routeSheetExpanded = true;
    passengerSheetStep = 'route';
    renderPassengerSheet(document.getElementById('passengerContainer'));
    setSheetHeight('expanded');
    setTimeout(function () {
        var to = document.getElementById('toAddr');
        if (to) to.focus();
        var btn = document.getElementById('routeNextBtn');
        if (btn && !btn.disabled && hideRecentAfterPick && btn.scrollIntoView) {
            btn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }, 100);
}

// ----- ЭКРАН 2: Откуда / Куда -----
function renderRouteStep(container) {
    var fromVal = window.passengerFromAddress || 'Моё местоположение';
    var toVal = window.passengerToAddress || '';
    var recent = window._passengerRecentList || getRecentAddresses();

    var recentHtml = '';
    if (!hideRecentAfterPick && recent.length) {
        recentHtml = '<div class="section-label" style="padding-left:0;">Недавние</div>' +
            '<div class="recent-list">' + recent.map(function (item, i) {
                return '<div class="recent-item" onclick="pickRecentAddress(' + i + ')">' +
                    '<span class="recent-pin">📍</span>' +
                    '<span class="recent-text"><strong>' + escapeHtml(item.to || item.label) + '</strong></span></div>';
            }).join('') + '</div>';
    }

    var isBtnEnabled = (window.passengerFromLat && window.passengerToLat) || (fromVal && fromVal !== 'Моё местоположение' && toVal);
    var btnDisabled = isBtnEnabled ? '' : 'disabled';

    container.innerHTML =
        '<button type="button" class="sheet-back-btn" onclick="goToHomeStep()">← Назад</button>' +
        '<div class="yandex-route-block" style="margin:0 0 12px 0;">' +
        '  <div class="route-connector"></div>' +
        '  <div class="route-line">' +
        '    <div class="route-dot-a"></div>' +
        '    <div class="route-input-wrap">' +
        '      <input type="text" class="route-input" id="fromAddr" placeholder="Откуда вас забрать?"' +
        '             value="' + escapeHtml(fromVal) + '" autocomplete="off"' +
        '             oninput="onAddressInput(\'from\', this.value)"' +
        '             onfocus="onAddressFocus(\'from\'); if(this.value===\'Моё местоположение\') this.value=\'\';"' +
        '             onblur="if(this.value===\'\') { this.value=\'Моё местоположение\'; }">' +
        '      <button type="button" class="route-clear-btn" onclick="clearFromAddress()">×</button>' +
        '    </div>' +
        '  </div>' +
        '  <div class="route-line">' +
        '    <div class="route-dot-b"></div>' +
        '    <div class="route-input-wrap">' +
        '      <input type="text" class="route-input" id="toAddr" placeholder="Куда едем?"' +
        '             value="' + escapeHtml(toVal) + '" autocomplete="off"' +
        '             oninput="onAddressInput(\'to\', this.value)"' +
        '             onfocus="onAddressFocus(\'to\')">' +
        '    </div>' +
        '  </div>' +
        '</div>' +
        '<div id="addressSuggest" class="address-suggest" style="display:none;"></div>' +
        '<div id="routeMetaBlock" class="route-meta-block" style="display:none;"></div>' +
        '<div class="cta-wrap" style="padding:8px 0 12px;">' +
        '  <button type="button" class="btn btn-primary yandex-cta" id="routeNextBtn"' +
        '          onclick="goToOrderStep()" ' + btnDisabled + '>Далее</button>' +
        '</div>' +
        recentHtml;

    setTimeout(function () {
        if (window.passengerRouteMeta) {
            showRouteMeta(window.passengerRouteMeta);
        }
    }, 50);
}

function goToHomeStep() {
    routeSheetExpanded = false;
    hideRecentAfterPick = false;
    passengerSheetStep = 'home';
    renderPassengerSheet(document.getElementById('passengerContainer'));
    setSheetHeight('mid');
}

// ----- ЭКРАН 3: тарифы + Заказать -----
function renderOrderStep(container) {
    var cities = (typeof CITIES !== 'undefined' ? CITIES : ['Краснодар']);
    var fromLabel = window.passengerFromAddress || 'Откуда';
    var toLabel = window.passengerToAddress || 'Куда';
    var meta = window.passengerRouteMeta;

    container.innerHTML =
        '<button type="button" class="sheet-back-btn" onclick="goToRouteStep()">← Маршрут</button>' +
        '<div class="order-summary">' +
        '  <div class="order-route-point"><span class="dot a"></span><span>' + escapeHtml(fromLabel) + '</span></div>' +
        '  <div class="order-route-point"><span class="dot b"></span><span>' + escapeHtml(toLabel) + '</span></div>' +
        (meta ? '<div class="route-meta-inline">≈ ' + meta.km + ' км · ~' + meta.mins + ' мин</div>' : '') +
        '</div>' +
        '<input type="hidden" id="fromAddr" value="' + escapeHtml(fromLabel) + '">' +
        '<input type="hidden" id="toAddr" value="' + escapeHtml(toLabel) + '">' +
        '<div class="section-label" style="padding-left:0;">Тариф</div>' +
        '<div class="horizontal-scroll-container" style="padding-left:0;padding-right:0;">' +
        Object.keys(CLASS_META).map(function (key) {
            var m = CLASS_META[key];
            return '<button type="button" class="class-btn ' + (key === currentClass ? 'active' : '') + '"' +
                ' onclick="setClass(\'' + key + '\', this)">' +
                '<span class="emoji">' + m.emoji + '</span>' +
                '<span class="class-name">' + m.name + '</span></button>';
        }).join('') +
        '</div>' +
        '<select class="input yandex-input" id="citySelect" style="display:none;">' +
        (function () {
            var cityList = cities.slice();
            if (window.passengerCity && cityList.indexOf(window.passengerCity) === -1) {
                cityList.unshift(window.passengerCity);
            }
            return cityList.map(function (c) {
                var sel = (window.passengerCity && c === window.passengerCity) ? ' selected' : '';
                return '<option value="' + escapeHtml(c) + '"' + sel + '>' + escapeHtml(c) + '</option>';
            }).join('');
        })() +
        '</select>' +
        '<textarea id="commentInput" style="display:none;" rows="2"></textarea>' +
        '<div class="section-label" style="padding-left:0;margin-top:8px;">Когда</div>' +
        '<div class="when-toggle">' +
        '  <button type="button" class="when-btn active" id="whenNowBtn" onclick="setOrderWhen(\'now\')">Сейчас</button>' +
        '  <button type="button" class="when-btn" id="whenLaterBtn" onclick="setOrderWhen(\'later\')">Ко времени</button>' +
        '</div>' +
        '<div id="preorderBox" style="display:none;margin:8px 0 12px;">' +
        '  <input type="datetime-local" class="input yandex-input" id="scheduledForInput">' +
        '  <div style="font-size:12px;color:var(--gray-light);margin-top:6px;">Предзаказ висит до 16 часов</div>' +
        '</div>' +
        '<div class="yandex-order-bar">' +
        '  <button type="button" class="yandex-side-btn" id="payToggleBtn" onclick="cyclePaymentMethod()" title="Оплата">' +
        (currentPaymentMethod === 'cash' ? '💵' : '💳') +
        '  </button>' +
        '  <button type="button" class="btn btn-primary yandex-cta" id="createOrderBtn" onclick="createOrder()">Заказать</button>' +
        '  <button type="button" class="yandex-side-btn" onclick="toggleCommentBox()" title="Комментарий">💬</button>' +
        '</div>' +
        '<div id="commentBox" style="display:none;margin-top:10px;">' +
        '  <textarea class="input yandex-input" id="commentInputVisible" rows="2"' +
        '            placeholder="Подъезд, код, детское кресло..."' +
        '            oninput="syncComment()"></textarea>' +
        '</div>';

    setSheetHeight('expanded');
}

function cyclePaymentMethod() {
    currentPaymentMethod = currentPaymentMethod === 'cash' ? 'card' : 'cash';
    var btn = document.getElementById('payToggleBtn');
    if (btn) btn.textContent = currentPaymentMethod === 'cash' ? '💵' : '💳';
    showToast(currentPaymentMethod === 'cash' ? 'Оплата: наличные' : 'Оплата: перевод');
}

function toggleCommentBox() {
    var box = document.getElementById('commentBox');
    if (!box) return;
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
}

function syncComment() {
    var vis = document.getElementById('commentInputVisible');
    var hid = document.getElementById('commentInput');
    if (vis && hid) hid.value = vis.value;
}

function goToRouteStep() {
    passengerSheetStep = 'route';
    routeSheetExpanded = true;
    renderPassengerSheet(document.getElementById('passengerContainer'));
    setSheetHeight('expanded');
}

function goToOrderStep() {
    var toEl = document.getElementById('toAddr');
    var fromEl = document.getElementById('fromAddr');
    
    var hasFromText = fromEl && fromEl.value.trim() && fromEl.value !== 'Моё местоположение';
    var hasFromCoords = !!window.passengerFromLat;

    if (!hasFromText && !hasFromCoords) {
        showToast('Укажите, откуда вас забрать');
        if (fromEl) fromEl.focus();
        return;
    }

    if (!toEl || !toEl.value.trim()) {
        showToast('Укажите куда');
        return;
    }

    if (!hasFromCoords && hasFromText) {
        resolveAndSetPoint('from', fromEl.value.trim()).then(function () {
            goToOrderStep();
        });
        return;
    }

    if (!window.passengerToLat) {
        resolveAndSetPoint('to', toEl.value.trim()).then(function (ok) {
            if (ok) {
                passengerSheetStep = 'order';
                renderPassengerSheet(document.getElementById('passengerContainer'));
            } else {
                showToast('Не удалось найти адрес «Куда»');
            }
        });
        return;
    }
    
    passengerSheetStep = 'order';
    renderPassengerSheet(document.getElementById('passengerContainer'));
}

function onPassengerRouteReady(meta) {
    showRouteMeta(meta);
    var btn = document.getElementById('routeNextBtn');
    if (btn) btn.disabled = false;
}

function showRouteMeta(meta) {
    var block = document.getElementById('routeMetaBlock');
    if (!block || !meta) return;
    block.style.display = 'block';
    block.innerHTML = '<span>≈ ' + meta.km + ' км</span><span>~' + meta.mins + ' мин</span>';
}

// ===== НЕДАВНИЕ АДРЕСА =====
function getRecentAddresses() {
    try {
        var raw = localStorage.getItem(RECENT_ADDR_KEY);
        var list = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(list)) return [];
        return list
            .filter(function (x) { return x && (x.to || x.label); })
            .filter(function (x) {
                var s = String(x.to || x.label);
                return s.length < 120 &&
                    !/городской округ|муниципальный район|сельское поселение|городское поселение/i.test(s);
            })
            .slice(0, 5);
    } catch (e) {
        return [];
    }
}

function saveRecentAddress(from, to) {
    if (!to) return;
    try {
        var list = getRecentAddresses().filter(function (x) {
            return (x.to || x.label) !== to;
        });
        list.unshift({ from: from || '', to: to, label: to, ts: Date.now() });
        localStorage.setItem(RECENT_ADDR_KEY, JSON.stringify(list.slice(0, 5)));
    } catch (e) {}
}

function pickRecentAddress(index) {
    var list = window._passengerRecentList || getRecentAddresses();
    var item = list[index];
    if (!item) return;
    var dest = item.to || item.label;
    window.passengerToAddress = dest;
    hideRecentAfterPick = true;

    if (passengerSheetStep === 'home') {
        expandRouteSheet();
        setTimeout(function () {
            var el = document.getElementById('toAddr');
            if (el) el.value = dest;
            resolveAndSetPoint('to', dest).then(function () {
                renderRouteStep(document.getElementById('passengerContainer'));
                setSheetHeight('expanded');
                var btn = document.getElementById('routeNextBtn');
                if (btn) btn.disabled = false;
            });
        }, 120);
    } else {
        var el = document.getElementById('toAddr');
        if (el) el.value = dest;
        resolveAndSetPoint('to', dest).then(function () {
            renderRouteStep(document.getElementById('passengerContainer'));
            setSheetHeight('expanded');
            var btn = document.getElementById('routeNextBtn');
            if (btn) btn.disabled = false;
        });
    }
}

// ===== АДРЕСА / ПОДСКАЗКИ =====
function onAddressFocus(target) {
    addressSuggestTarget = target;
}

function onAddressInput(target, value) {
    addressSuggestTarget = target;
    clearTimeout(addressSuggestTimer);
    var box = document.getElementById('addressSuggest');

    if (target === 'from' && (!value || value.trim() === '')) {
        window.passengerFromLat = null;
        window.passengerFromLon = null;
        window.passengerFromAddress = null;
        window.passengerFromManual = false;
    }

    if (!value || value.length < 3) {
        if (box) box.style.display = 'none';
        if (target === 'to') {
            if (typeof clearPassengerRouteB === 'function') clearPassengerRouteB();
        }
        if (target === 'from' || target === 'to') {
            renderRouteStep(document.getElementById('passengerContainer'));
            setTimeout(function() {
                var el = document.getElementById(target === 'from' ? 'fromAddr' : 'toAddr');
                if (el) { el.focus(); el.value = value; }
            }, 10);
        }
        return;
    }

    if (box) {
        box.style.display = 'block';
        box.innerHTML = '<div class="address-suggest-item" style="opacity:0.6;cursor:default;">Ищем адрес...</div>';
    }

    addressSuggestTimer = setTimeout(async function () {
        if (typeof geocodeAddressClient !== 'function') return;
        var results = await geocodeAddressClient(value);
        var currentInput = document.getElementById(target === 'from' ? 'fromAddr' : 'toAddr');
        if (!currentInput || currentInput.value.trim() !== value.trim()) return;
        
        if (!results || !results.length) {
            if (box) {
                box.style.display = 'block';
                box.innerHTML = '<div class="address-suggest-item" style="opacity:0.6;cursor:default;">Ничего не найдено. Уточните город или улицу.</div>';
            }
        } else {
            renderAddressSuggest(results, target);
        }
    }, 800);
}

function renderAddressSuggest(results, target) {
    var box = document.getElementById('addressSuggest');
    if (!box) return;
    if (!results || !results.length) {
        box.style.display = 'block';
        box.innerHTML = '<div class="address-suggest-item" style="opacity:0.75;cursor:default;">Ничего не найдено — укажите город, например: Тольятти, ул. Ленина</div>';
        box._results = [];
        return;
    }
    box.style.display = 'block';

    var baseLat = window.passengerFromLat || (passengerMap ? passengerMap.getCenter().lat : null);
    var baseLon = window.passengerFromLon || (passengerMap ? passengerMap.getCenter().lng : null);

    box.innerHTML = results.map(function (r, i) {
        var title = r.main || shortenAddress(r.display);
        var sub = r.sub || '';
        var distHtml = '';
        if (baseLat != null && baseLon != null && r.lat && r.lon && typeof haversineKm === 'function') {
            var km = haversineKm(baseLat, baseLon, r.lat, r.lon);
            var distLabel = km < 1 ? (Math.round(km * 1000) + ' м') : (km.toFixed(1).replace('.', ',') + ' км');
            distHtml = '<span class="suggest-dist">' + distLabel + '</span>';
        }
        return '<div class="address-suggest-item" onclick="pickAddressSuggestion(' + i + ', \'' + target + '\')">' +
            '<div class="suggest-text">' +
            '<div class="suggest-title">' + escapeHtml(title) + '</div>' +
            (sub ? '<div class="suggest-sub">' + escapeHtml(sub) + '</div>' : '') +
            '</div>' + distHtml +
            '</div>';
    }).join('');
    box._results = results;
    box._target = target;
}

function shortenAddress(full) {
    if (!full) return '';
    var parts = String(full).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (parts.length >= 2 && /^\d/.test(parts[0]) && !/^\d/.test(parts[1])) {
        return (parts[1] + ', ' + parts[0] + (parts[2] ? ', ' + parts[2] : ''));
    }
    return parts.slice(0, 3).join(', ');
}

async function pickAddressSuggestion(index, target) {
    var box = document.getElementById('addressSuggest');
    if (!box || !box._results) return;
    var item = box._results[index];
    if (!item) return;
    box.style.display = 'none';
    
    var short = item.display || item.main || shortenAddress(item.display);
    
    if (target === 'from') {
        var el = document.getElementById('fromAddr');
        if (el) el.value = short;
        window.passengerFromAddress = short;
        window.passengerFromManual = true;
        if (typeof setPassengerPointA === 'function') setPassengerPointA(item.lat, item.lon, short, false);
    } else {
        var el2 = document.getElementById('toAddr');
        if (el2) el2.value = short;
        window.passengerToAddress = short;
        if (typeof setPassengerPointB === 'function') setPassengerPointB(item.lat, item.lon, short);
        hideRecentAfterPick = true;
    }
    
    renderRouteStep(document.getElementById('passengerContainer'));
    setSheetHeight('expanded');
}

async function resolveAndSetPoint(target, query) {
    if (typeof geocodeAddressClient !== 'function') return false;
    var results = await geocodeAddressClient(query);
    if (!results || !results[0]) return false;
    var item = results[0];
    
    var short = item.display || item.main || shortenAddress(item.display);
    
    if (target === 'from') {
        window.passengerFromAddress = short;
        window.passengerFromManual = true;
        if (typeof setPassengerPointA === 'function') setPassengerPointA(item.lat, item.lon, short, false);
        var el = document.getElementById('fromAddr');
        if (el) el.value = short;
    } else {
        window.passengerToAddress = short;
        if (typeof setPassengerPointB === 'function') setPassengerPointB(item.lat, item.lon, short);
        var el2 = document.getElementById('toAddr');
        if (el2) el2.value = short;
    }
    return true;
}

function clearFromAddress() {
    var el = document.getElementById('fromAddr');
    if (el) el.value = '';
    window.passengerFromManual = true;
    window.passengerFromAddress = null;
    window.passengerFromLat = null;
    window.passengerFromLon = null;
    renderRouteStep(document.getElementById('passengerContainer'));
}

function setClass(className, btn) {
    currentClass = className;
    document.querySelectorAll('.class-btn').forEach(function (b) { b.classList.remove('active'); });
    if (btn) btn.classList.add('active');
}

function setPaymentMethod(method, btn) {
    currentPaymentMethod = method;
    document.querySelectorAll('.payment-btn').forEach(function (b) { b.classList.remove('active'); });
    if (btn) btn.classList.add('active');
}

// ===== ШТОРКА =====
function setSheetHeight(mode) {
    var sheet = document.getElementById('passengerBottomSheet');
    if (!sheet) return;
    sheet.classList.remove('sheet-collapsed', 'sheet-mid', 'sheet-expanded');
    sheet.classList.add(
        mode === 'collapsed' ? 'sheet-collapsed' :
        mode === 'expanded' ? 'sheet-expanded' : 'sheet-mid'
    );
    setTimeout(function () {
        if (passengerMap) passengerMap.invalidateSize();
    }, 320);
}

function initPassengerSheetSwipe() {
    var sheet = document.getElementById('passengerBottomSheet');
    var handle = sheet && sheet.querySelector('.bottom-sheet-handle');
    if (!sheet || !handle || handle._swipeBound) return;
    handle._swipeBound = true;
    var startY = 0, currentY = 0, dragging = false;
    handle.addEventListener('touchstart', function (e) {
        dragging = true;
        startY = e.touches[0].clientY;
        sheet.style.transition = 'none';
    }, { passive: true });
    handle.addEventListener('touchmove', function (e) {
        if (!dragging) return;
        currentY = e.touches[0].clientY;
        var dy = currentY - startY;
        if (dy > 0) sheet.style.transform = 'translateY(' + Math.min(dy, 200) + 'px)';
    }, { passive: true });
    handle.addEventListener('touchend', function () {
        if (!dragging) return;
        dragging = false;
        sheet.style.transition = '';
        sheet.style.transform = '';
        var dy = currentY - startY;
        if (dy > 80) {
            if (sheet.classList.contains('sheet-expanded')) setSheetHeight('mid');
            else if (typeof passengerSheetStep !== 'undefined' && passengerSheetStep === 'home') {
                setSheetHeight('mid');
            } else {
                setSheetHeight('collapsed');
            }
        } else if (dy < -40) {
            setSheetHeight('expanded');
        }
        startY = currentY = 0;
    });
}

// ===== СПИСОК ЗАКАЗОВ =====
async function loadPassengerOrders() {
    var container = document.getElementById('passengerContainer');
    if (!container) return;
    passengerScrollPosition = container.scrollTop;
    if (lastPassengerOrdersHash === '') {
        container.innerHTML = '<div class="empty-state">🔄 Загрузка...</div>';
    }
    try {
        var data = await apiGetOrders();
        var orders = (data.orders || []).filter(function (o) {
            return o.userId === currentUser.id;
        }).reverse();
        var newHash = JSON.stringify(orders.map(function (o) {
            return { id: o.id, status: o.status, price: o.price, offers: (o.offers || []).length };
        }));
        if (lastPassengerOrdersHash === newHash) {
            container.scrollTop = passengerScrollPosition;
            return;
        }
        lastPassengerOrdersHash = newHash;

        if (orders.length === 0) {
            container.innerHTML =
                '<div class="empty-state">' +
                '<div style="font-size:32px;margin-bottom:8px;">📭</div>' +
                '<div>Нет заказов</div>' +
                '<button class="btn btn-primary" style="margin-top:16px" onclick="showPassengerView(\'create\')">Куда едем?</button>' +
                '</div>';
            return;
        }

        container.style.opacity = '0.5';
        container.innerHTML = orders.map(renderOrderCardHtml).join('');
        setTimeout(function () {
            container.scrollTop = passengerScrollPosition;
            container.style.opacity = '1';
        }, 50);
    } catch (e) {
        console.error(e);
        if (lastPassengerOrdersHash === '') {
            container.innerHTML = '<div class="empty-state">⚠️ Ошибка</div>';
        }
    }
}

function renderOrderCardHtml(order) {
    var meta = CLASS_META[order.class] || CLASS_META.econom;
    var classText = meta.emoji + ' ' + meta.name;
    var statusMap = {
        active: '⏳ Ожидает водителя',
        offered: '💰 Есть предложения',
        taken: '✅ Водитель назначен',
        arrived: '📍 Водитель на месте',
        in_progress: '🚗 Поездка',
        completed: '🏁 Завершён'
    };
    var statusText = statusMap[order.status] || '❓ Статус';
    if (order.is_preorder) {
        var when = order.scheduled_for
            ? new Date(order.scheduled_for * 1000).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
            : '';
        statusText = '📅 Предзаказ' + (when ? ' · ' + when : '') + (order.status === 'offered' ? ' · есть цены' : '');
    }
    var paymentLabel = order.payment_method === 'cash' ? '💰 Наличные' : '💳 Перевод';

    var driverBlock = '';
    if (['taken', 'arrived', 'in_progress'].indexOf(order.status) !== -1 && order.driverInfo) {
        var d = order.driverInfo;
        var car = d.car || {};
        driverBlock =
            '<div class="driver-card">' +
            '<div class="driver-name">' + escapeHtml(d.name) + ' · ⭐ ' + (d.rating != null ? d.rating : '—') + '</div>' +
            '<div class="driver-car">' + escapeHtml(car.color || '') + ' ' + escapeHtml(car.model || '') +
            (car.plate ? ' · ' + escapeHtml(car.plate) : '') + '</div></div>';
    }

    var actions = '';
    if (['taken', 'arrived', 'in_progress'].indexOf(order.status) !== -1) {
        actions += '<button class="btn btn-chat" onclick="openChat(\'' + order.id + '\')">Чат</button>';
    }
    if (order.status === 'taken') {
        actions += '<button class="btn btn-danger-outline" onclick="cancelTakenOrder(\'' + order.id + '\')">Отменить</button>';
    }
    if (order.status === 'arrived') {
        actions += '<button class="btn btn-primary" onclick="passengerExiting(\'' + order.id + '\')">Выхожу</button>';
    }
    if (order.status === 'active' || order.status === 'offered') {
        actions += '<button class="btn btn-secondary" onclick="cancelOrder(\'' + order.id + '\')">Отменить</button>';
    }
    if (order.status === 'completed' && !order.rated_by_passenger) {
        actions += '<button class="btn btn-primary" onclick="rateDriver(\'' + order.id + '\')">Оценить</button>';
    }

    var offersBlock = '';
    if (order.offers && order.offers.length > 0) {
        var canAccept = order.status === 'active' || order.status === 'offered';
        offersBlock =
            '<div class="offers-block"><div class="offers-title">Предложения · ' + order.offers.length + '</div>' +
            order.offers.slice(0, 5).map(function (offer) {
                return '<div class="offer-item"><div>' +
                    '<div class="offer-price">' + offer.price + ' ₽</div>' +
                    '<div class="offer-meta">' + offer.time + ' мин · ' + escapeHtml(offer.driverName || 'Водитель') + '</div>' +
                    '</div>' +
                    (canAccept
                        ? '<button class="btn btn-primary btn-sm" onclick="acceptOffer(\'' + order.id + '\', \'' + offer.driverId + '\')">Выбрать</button>'
                        : '') +
                    '</div>';
            }).join('') + '</div>';
    }

    return '<div class="order-card" style="margin-left:0;margin-right:0;">' +
        '<div class="order-card-top"><div class="order-status">' + statusText + '</div>' +
        '<div class="order-class">' + classText + '</div></div>' +
        '<div class="order-payment">' + paymentLabel + '</div>' +
        '<div class="order-route">' +
        '<div class="order-route-point"><span class="dot a"></span><span>' + escapeHtml(order.from) + '</span></div>' +
        '<div class="order-route-point"><span class="dot b"></span><span>' + escapeHtml(order.to) + '</span></div>' +
        '</div>' + driverBlock + offersBlock +
        '<div class="order-actions">' + actions + '</div></div>';
}

// ===== СОЗДАНИЕ / ОТМЕНА =====
if (typeof window.orderWhenMode === 'undefined') window.orderWhenMode = 'now';

function setOrderWhen(mode) {
    window.orderWhenMode = mode === 'later' ? 'later' : 'now';
    var nowBtn = document.getElementById('whenNowBtn');
    var laterBtn = document.getElementById('whenLaterBtn');
    var box = document.getElementById('preorderBox');
    if (nowBtn) nowBtn.classList.toggle('active', window.orderWhenMode === 'now');
    if (laterBtn) laterBtn.classList.toggle('active', window.orderWhenMode === 'later');
    if (box) box.style.display = window.orderWhenMode === 'later' ? 'block' : 'none';
    if (window.orderWhenMode === 'later') {
        var inp = document.getElementById('scheduledForInput');
        if (inp && !inp.value) {
            var d = new Date(Date.now() + 60 * 60 * 1000);
            d = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
            inp.value = d.toISOString().slice(0, 16);
        }
    }
}

async function createOrder() {
    syncComment();
    var cityEl = document.getElementById('citySelect');
    var city = (window.passengerCity && String(window.passengerCity).trim())
        ? String(window.passengerCity).trim()
        : (cityEl && cityEl.value ? cityEl.value : 'Россия');

    var fromEl = document.getElementById('fromAddr');
    var toEl = document.getElementById('toAddr');
    var from = fromEl ? fromEl.value.trim() : (window.passengerFromAddress || '');
    var to = toEl ? toEl.value.trim() : (window.passengerToAddress || '');
    var commentEl = document.getElementById('commentInput');
    var comment = commentEl ? commentEl.value.trim() : '';

    if (!from || !to) {
        showToast('Заполните Откуда и Куда');
        return;
    }

    var btn = document.getElementById('createOrderBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Создаём...';
    }

    try {
        var isPreorder = window.orderWhenMode === 'later';
        var scheduledFor = null;
        if (isPreorder) {
            var schEl = document.getElementById('scheduledForInput');
            if (!schEl || !schEl.value) {
                showToast('Укажите дату и время подачи');
                if (btn) { btn.disabled = false; btn.textContent = 'Заказать'; }
                return;
            }
            scheduledFor = Math.floor(new Date(schEl.value).getTime() / 1000);
            if (!scheduledFor || scheduledFor < Math.floor(Date.now() / 1000) + 20 * 60) {
                showToast('Предзаказ — минимум через 20 минут');
                if (btn) { btn.disabled = false; btn.textContent = 'Заказать'; }
                return;
            }
        }
        var data = await apiCall('create', {
            city: city,
            from: from,
            to: to,
            class: currentClass,
            comment: comment,
            userId: currentUser.id,
            userName: currentUser.name,
            payment_method: currentPaymentMethod,
            is_preorder: isPreorder,
            scheduled_for: scheduledFor
        });
        if (data.success) {
            saveRecentAddress(from, to);
            showToast('✅ Заказ создан! Ищем водителя...');
            
            // [ФИЧА] Переходим в режим ожидания
            window.currentOrderId = data.order ? data.order.id : data.id; 
            passengerSheetStep = 'waiting';
            renderPassengerSheet(document.getElementById('passengerContainer'));
            setSheetHeight('expanded');
            
            // Сразу запускаем опрос
            setTimeout(function() {
                if (window.currentOrderId) startOffersPolling();
            }, 1000);

        } else {
            showToast(data.error || 'Ошибка');
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Заказать';
            }
        }
    } catch (e) {
        showToast('Ошибка');
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Заказать';
        }
    }
}

async function cancelOrder(orderId) {
    if (confirm('Отменить заказ?')) {
        await apiDeleteOrder(orderId);
        lastPassengerOrdersHash = '';
        loadPassengerOrders();
    }
}

async function cancelTakenOrder(orderId) {
    if (!confirm('Водитель уже принял заказ. Отменить поездку?')) return;
    try {
        var data = await apiCall('cancelTaken', { orderId: orderId, userId: currentUser.id });
        if (data.success) {
            showToast('✅ Заказ отменён. Водитель уведомлён.');
            await sendSystemMessage(orderId, 'Пассажир отменил заказ');
            lastPassengerOrdersHash = '';
            loadPassengerOrders();
        } else {
            showToast(data.error || 'Ошибка отмены');
        }
    } catch (e) {
        showToast('Ошибка связи');
    }
}

function rateDriver(orderId) {
    currentRatingOrderId = orderId;
    currentRatingType = 'passenger';
    showRatingModal();
}

async function acceptOffer(orderId, driverId) {
    if (!confirm('Выбрать этого водителя?')) return;
    try {
        var data = await apiCall('acceptOffer', {
            orderId: orderId,
            driverId: driverId,
            userId: currentUser.id
        });
        if (data.success) {
            showToast('✅ Водитель выбран! Ожидайте.');
            loadPassengerOrders();
        } else {
            showToast(data.error || 'Ошибка');
        }
    } catch (e) {
        showToast('Ошибка связи');
    }
}

async function passengerExiting(orderId) {
    try {
        await apiCall('sendMessage', {
            orderId: orderId,
            message: {
                from: 'passenger',
                text: '🚶 Клиент выходит!',
                time: Math.floor(Date.now() / 1000)
            }
        });
        showToast('✅ Водитель уведомлён. Выходите, встречайте машину!');
        if (typeof currentChatOrderId !== 'undefined' && currentChatOrderId === orderId) {
            refreshChat();
        }
    } catch (e) {
        showToast('Ошибка отправки');
    }
}

// ==========================================================
// [ФИЧА] РЕЖИМ ОЖИДАНИЯ ВОДИТЕЛЯ (Аукцион в шторке)
// ==========================================================

var orderTimerInterval = null;
var offersPollInterval = null;
var orderTimeLeft = 120; // 2 минуты

function startOrderTimer() {
    if (orderTimerInterval) clearInterval(orderTimerInterval);
    orderTimeLeft = 120;
    orderTimerInterval = setInterval(function() {
        orderTimeLeft--;
        var bar = document.getElementById('waitingTimerBar');
        var text = document.getElementById('waitingTimerText');
        
        if (bar) bar.style.width = (orderTimeLeft / 120 * 100) + '%';
        if (text) {
            var m = Math.floor(orderTimeLeft / 60);
            var s = orderTimeLeft % 60;
            text.textContent = m + ':' + String(s).padStart(2, '0');
        }
        
        if (orderTimeLeft <= 0) {
            clearInterval(orderTimerInterval);
            showToast('⏰ Время вышло. Продлеваем поиск...');
        }
    }, 1000);
}

function startOffersPolling() {
    if (offersPollInterval) clearInterval(offersPollInterval);
    
    // Запоминаем, сколько офферов было в прошлый раз
    window._lastOffersCount = 0;
    
    offersPollInterval = setInterval(async function() {
        if (passengerSheetStep !== 'waiting') return;
        try {
            var data = await apiGetOrders();
            var myOrder = (data.orders || []).find(function(o) { return o.id === window.currentOrderId; });
            if (!myOrder) return;
            
            // Если водитель принял заказ
            if (myOrder.status === 'taken' || myOrder.status === 'arrived') {
                clearInterval(offersPollInterval);
                clearInterval(orderTimerInterval);
                passengerSheetStep = 'orders';
                showPassengerView('orders');
                showToast('🎉 Вас выбрали! Водитель уже едет.');
                return;
            }
            
            // Если появились офферы
            if (myOrder.offers && myOrder.offers.length > 0) {
                var currentCount = myOrder.offers.length;
                
                // [ФИЧА] Если офферов стало больше — играем звук!
                if (currentCount > window._lastOffersCount) {
                    if (typeof playNotificationSound === 'function') {
                        playNotificationSound();
                    }
                    // Если это первый оффер, поменяем заголовок
                    if (window._lastOffersCount === 0) {
                        var header = document.querySelector('.waiting-header');
                        if (header) header.textContent = '💰 Есть предложения!';
                    }
                }
                window._lastOffersCount = currentCount;
                
                renderOffersIntoSheet(myOrder.offers, myOrder.id);
            }
        } catch (e) {}
    }, 3000);
}

function renderOffersIntoSheet(offers, orderId) {
    var scroll = document.getElementById('offersScroll');
    if (!scroll) return;
    
    if (!offers || offers.length === 0) {
        scroll.innerHTML = '<div class="empty-state" style="padding:20px;font-size:13px;">Ожидаем предложения от водителей...</div>';
        return;
    }

    scroll.innerHTML = offers.map(function(offer) {
        return '<button class="offer-card" onclick="acceptOffer(\'' + orderId + '\', \'' + offer.driverId + '\')">' +
            '<div class="offer-card-price">' + offer.price + ' ₽</div>' +
            '<div class="offer-card-time">⏱ ' + offer.time + ' мин</div>' +
            '<div class="offer-card-driver">🚕 ' + escapeHtml(offer.driverName || 'Водитель') + '</div>' +
            '<div class="offer-card-btn">Выбрать</div>' +
            '</button>';
    }).join('');
}

function renderWaitingStep(container) {
    container.innerHTML =
        '<div class="waiting-timer-wrap" style="padding: 12px 16px 0;">' +
        '  <div class="waiting-timer-track" style="width:100%;height:4px;background:var(--gray);border-radius:2px;overflow:hidden;">' +
        '    <div id="waitingTimerBar" class="waiting-timer-bar" style="width:100%;height:100%;"></div>' +
        '  </div>' +
        '  <div id="waitingTimerText" class="waiting-timer-text" style="text-align:center;font-size:13px;color:var(--gray-light);margin-top:6px;">2:00</div>' +
        '</div>' +
        '<div class="waiting-header">⏳ Ищем водителя...</div>' +
        '<div class="waiting-sub">Водители предлагают цену — выберите лучшую</div>' +
        '<div class="horizontal-scroll-container" id="offersScroll" style="padding:0 16px 16px;">' +
        '  <div class="empty-state" style="padding:20px;font-size:13px;">Ожидаем предложения от водителей...</div>' +
        '</div>' +
        '<div style="padding: 0 16px 16px;">' +
        '  <button class="btn btn-secondary" style="width:100%;" onclick="cancelActiveOrder()">Отменить заказ</button>' +
        '</div>';
        
    startOrderTimer();
    startOffersPolling();
}

async function cancelActiveOrder() {
    if (!window.currentOrderId) return;
    if (!confirm('Отменить поиск водителя?')) return;
    clearInterval(orderTimerInterval);
    clearInterval(offersPollInterval);
    await apiDeleteOrder(window.currentOrderId);
    window.currentOrderId = null;
    passengerSheetStep = 'home';
    showPassengerView('create');
}
