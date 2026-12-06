(() => {
    const apiUrl = '/src/controlls/php/api.php?route=admin_database';
    const tableSelect = document.getElementById('admdb-table');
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