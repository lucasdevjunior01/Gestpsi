// Inicialização
document.addEventListener('DOMContentLoaded', () => {
    bindAuth();
    bindReportForm();
    bindGlobalEvents();
    bindCharts();
    carregarSessao();
});

let currentUserId = null;
let sessoes = [];

const api = async (path, options = {}) => {
    const csrf = document.cookie.split('; ').find(item => item.startsWith('gestorpsi_csrf='))?.split('=')[1];
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (csrf) headers['X-CSRF-Token'] = decodeURIComponent(csrf);
    let response;
    try {
        response = await fetch(path, { credentials: 'include', ...options, headers });
    } catch {
        throw new Error('O servidor não está disponível. No terminal, execute: .venv/bin/python backend.py');
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || 'Não foi possível concluir a operação.');
    return body;
};

function bindAuth() {
    document.querySelectorAll('[data-auth-mode]').forEach(tab => tab.addEventListener('click', () => {
        const register = tab.dataset.authMode === 'register';
        document.querySelectorAll('.auth-tab').forEach(item => item.classList.toggle('active', item === tab));
        document.getElementById('login-form').classList.toggle('is-hidden', register);
        document.getElementById('register-form').classList.toggle('is-hidden', !register);
        document.getElementById('auth-message').textContent = '';
    }));
    document.getElementById('login-form').addEventListener('submit', event => autenticar(event, false));
    document.getElementById('register-form').addEventListener('submit', event => autenticar(event, true));
}

async function autenticar(event, registrar) {
    event.preventDefault();
    const form = event.currentTarget;
    const message = document.getElementById('auth-message');
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    message.textContent = 'Verificando seus dados...';
    try {
        const prefix = registrar ? 'register' : 'login';
        const payload = { email: document.getElementById(`${prefix}-email`).value, password: document.getElementById(`${prefix}-password`).value };
        if (registrar) payload.name = document.getElementById('register-name').value;
        const user = await api(`/api/auth/${registrar ? 'register' : 'login'}`, { method: 'POST', body: JSON.stringify(payload) });
        abrirPainel(user);
    } catch (error) {
        message.textContent = error.message || 'Não foi possível criar a conta. Tente novamente.';
    } finally {
        button.disabled = false;
    }
}

async function carregarSessao() {
    try { abrirPainel(await api('/api/auth/me')); } catch { document.getElementById('auth-shell').classList.remove('is-hidden'); }
}

function abrirPainel(user) {
    document.getElementById('auth-shell').classList.add('is-hidden');
    document.querySelector('.container').classList.remove('is-hidden');
    document.querySelector('.user-info span').textContent = user.name;
    document.getElementById('welcome-name').textContent = user.name.split(' ')[0];
    currentUserId = user.id;
    sessoes = readCollection('sessoes');
    const perfil = readCollection('perfil');
    if (perfil.length) document.querySelectorAll('.settings-form input, .settings-form textarea').forEach((field, index) => { if (perfil[index]) field.value = perfil[index]; });
    document.querySelector('.welcome-row .eyebrow').textContent = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
    carregarDados();
    renderizarDashboard();
}

function carregarDados() {
    renderizarPacientes();
    renderizarFinanceiro();
    renderizarBlog();
    renderizarMateriais();
}

function renderizarDashboard() {
    renderizarPacientes();
    document.getElementById('count-agenda').innerText = sessoes.length;
    renderizarFinanceiro();
    const lista = document.getElementById('lista-sessoes');
    const proximas = sessoes.slice(-3).reverse();
    lista.innerHTML = proximas.length ? proximas.map(sessao => `<li><strong>${escapeHtml(sessao.hora)}</strong><span>${escapeHtml(sessao.paciente)} <small>• Atendimento confirmado</small></span></li>`).join('') : '<li class="empty-list"><i class="fas fa-calendar-check"></i><span>Nenhum atendimento agendado ainda.</span></li>';
    renderizarGraficos('week');
}

async function sair() {
    try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } finally { window.location.reload(); }
}

function bindReportForm() {
    document.getElementById('report-form').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button');
        const output = document.getElementById('report-output');
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Organizando...';
        try {
            const report = await api('/api/reports/generate', { method: 'POST', body: JSON.stringify({
                patient_name: document.getElementById('report-patient').value,
                period: document.getElementById('report-period').value,
                observations: document.getElementById('report-observations').value
            }) });
            output.innerHTML = `<div class="report-result"><p class="eyebrow">Rascunho para revisão</p><h3>${escapeHtml(report.title)}</h3><p class="report-meta">${escapeHtml(report.period)}</p><div class="report-text">${escapeHtml(report.content)}</div><div class="review-warning"><i class="fas fa-triangle-exclamation"></i><span>Revise, edite e confirme este conteúdo antes de utilizá-lo. Ele não substitui seu julgamento profissional.</span></div></div>`;
        } catch (error) {
            output.innerHTML = `<div class="empty-state"><i class="fas fa-circle-exclamation"></i><h3>Não foi possível gerar</h3><p>${escapeHtml(error.message)}</p></div>`;
        } finally {
            button.disabled = false;
            button.innerHTML = '<i class="fas fa-wand-magic-sparkles"></i> Gerar rascunho';
        }
    });
}

function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
}

// Navegação entre abas
function showSection(sectionId, selectedItem) {
    const section = document.getElementById(sectionId);
    if (!section) return;
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    section.classList.add('active');
    document.querySelectorAll('nav li').forEach(l => l.classList.remove('active'));
    (selectedItem || document.querySelector(`nav li[onclick*="${sectionId}"]`))?.classList.add('active');
    
    const titles = {
        'dashboard': 'Visão Geral',
        'pacientes': 'Gestão de Pacientes',
        'agenda': 'Agenda de Sessões',
        'financeiro': 'Controle Financeiro',
        'relatorios': 'Relatórios com IA',
        'escalas': 'Escalas e rastreios',
        'biblioteca': 'Biblioteca clínica',
        'financeiro': 'Financeiro',
        'configuracoes': 'Configurações',
        'blog': 'Blog & Site'
    };
    document.getElementById('page-title').innerText = titles[sectionId];
    
    if(sectionId === 'agenda') renderizarCalendario();
    if(sectionId === 'financeiro') renderizarFinanceiro();
    if(sectionId === 'blog') renderizarBlog();
    if(sectionId === 'biblioteca') renderizarMateriais();
}

// Funções de Pacientes
function salvarPaciente() {
    const nome = document.getElementById('nome-paciente').value.trim();
    const cpf = document.getElementById('cpf-paciente').value.trim();
    const email = document.getElementById('email-paciente').value.trim();
    if(!nome || !cpf) return mostrarToast('Informe nome e documento do paciente.', 'error');
    
    const pacientes = readCollection('pacientes');
    pacientes.push({ nome, cpf, email, ultimaSessao: '-', status: 'Ativo' });
    localStorage.setItem(storageKey('pacientes'), JSON.stringify(pacientes));
    
    fecharModal('modal-paciente');
    document.getElementById('nome-paciente').value = '';
    document.getElementById('cpf-paciente').value = '';
    document.getElementById('email-paciente').value = '';
    renderizarPacientes();
    renderizarDashboard();
    mostrarToast('Paciente cadastrado com sucesso.');
}

function renderizarPacientes() {
    const pacientes = readCollection('pacientes');
    const tbody = document.getElementById('tabela-pacientes');
    tbody.innerHTML = '';
    
    pacientes.forEach((p, index) => {
        tbody.innerHTML += `
            <tr>
                <td><strong>${escapeHtml(p.nome)}</strong></td>
                <td><span class="patient-type">Acompanhamento</span></td>
                <td>${escapeHtml(p.ultimaSessao)}</td>
                <td><span class="status-pill">${escapeHtml(p.status)}</span></td>
                <td><button onclick="excluirPaciente(${index})" class="btn-secondary" style="padding:5px 10px;">Excluir</button></td>
            </tr>
        `;
    });
    document.getElementById('count-pacientes').innerText = pacientes.length;
}

function filtrarPacientes() {
    const query = document.getElementById('busca-paciente').value.toLowerCase().trim();
    document.querySelectorAll('#tabela-pacientes tr').forEach(row => { row.hidden = query && !row.textContent.toLowerCase().includes(query); });
}

function excluirPaciente(index) {
    const pacientes = readCollection('pacientes');
    pacientes.splice(index, 1);
    localStorage.setItem(storageKey('pacientes'), JSON.stringify(pacientes));
    renderizarPacientes();
    renderizarDashboard();
    mostrarToast('Paciente removido.');
}

// Funções de Agenda
let calendarioAtual = new Date();

function salvarSessao() {
    const paciente = document.getElementById('sessao-paciente').value.trim();
    const data = document.getElementById('sessao-data').value;
    const hora = document.getElementById('sessao-hora').value;
    const tipo = document.getElementById('sessao-tipo').value;
    if(!paciente || !data || !hora) return mostrarToast('Preencha paciente, data e horário.', 'error');
    
    sessoes.push({ data, hora, paciente, tipo });
    localStorage.setItem(storageKey('sessoes'), JSON.stringify(sessoes));
    
    fecharModal('modal-sessao');
    renderizarCalendario();
    renderizarDashboard();
    mostrarToast('Atendimento agendado.');
}

function renderizarCalendario() {
    const dias = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
    const mesAtual = calendarioAtual.getMonth();
    const anoAtual = calendarioAtual.getFullYear();
    const nomeMes = calendarioAtual.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    document.getElementById('mes-ano').textContent = nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1);
    const totalDias = new Date(anoAtual, mesAtual + 1, 0).getDate();
    
    let html = '';
    for(let i=1; i<=totalDias; i++) {
        const diaSemana = new Date(anoAtual, mesAtual, i).getDay();
        const dataStr = `${anoAtual}-${String(mesAtual+1).padStart(2,'0')}-${String(i).padStart(2,'0')}`;
        
        const eventosDia = sessoes.filter(s => s.data === dataStr);
        const classe = eventosDia.length > 0 ? 'has-event' : '';
        
        html += `
            <button class="calendar-day ${classe}" type="button" onclick="abrirModalSessao('${dataStr}')">
                <strong>${i}</strong> <br>
                ${dias[diaSemana]}
                ${eventosDia.map(e => `<span>${escapeHtml(e.paciente)} às ${escapeHtml(e.hora)}</span>`).join('')}
            </button>
        `;
    }
    document.getElementById('calendario').innerHTML = html;
    document.getElementById('count-agenda').innerText = sessoes.length;
}

function mudarMes(delta) {
    calendarioAtual.setMonth(calendarioAtual.getMonth() + delta);
    renderizarCalendario();
}

function iniciarEscala(nome) {
    const modal = abrirFormularioRapido(`Iniciar ${nome}`, `
        <p class="form-hint">Registre uma resposta inicial. O resultado é um rastreio e deve ser interpretado com contexto clínico.</p>
        <label>Paciente<input id="quick-patient" required placeholder="Nome ou identificador interno"></label>
        <label>Resultado observado<select id="quick-result"><option>Sem alteração relevante</option><option>Acompanhar evolução</option><option>Requer investigação complementar</option></select></label>
        <label>Observação<textarea id="quick-note" required minlength="5" placeholder="Registre o contexto da aplicação..."></textarea></label>`);
    modal.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const registros = readCollection('escalas');
        registros.push({ nome, paciente: modal.querySelector('#quick-patient').value.trim(), resultado: modal.querySelector('#quick-result').value, observacao: modal.querySelector('#quick-note').value.trim(), data: new Date().toISOString() });
        localStorage.setItem(storageKey('escalas'), JSON.stringify(registros));
        fecharModalRapido(modal);
        mostrarToast(`${nome} registrado para revisão.`);
    });
}

// Funções Financeiro
function salvarFinanceiro() {
    const paciente = document.getElementById('fin-paciente').value;
    const data = document.getElementById('fin-data').value;
    const valor = parseFloat(document.getElementById('fin-valor').value);
    const status = document.getElementById('fin-status').value;
    
    if(!paciente || !Number.isFinite(valor) || valor <= 0) return mostrarToast('Informe um paciente e um valor válido.', 'error');
    
    const financeiro = readCollection('financeiro');
    financeiro.push({ data, paciente, valor, status });
    localStorage.setItem(storageKey('financeiro'), JSON.stringify(financeiro));
    
    fecharModal('modal-financeiro');
    renderizarFinanceiro();
    renderizarDashboard();
    mostrarToast('Lançamento financeiro salvo.');
}

function renderizarFinanceiro() {
    const dados = readCollection('financeiro');
    const tbody = document.getElementById('tabela-financeiro');
    tbody.innerHTML = '';
    let total = 0;
    
    dados.forEach(f => {
        const valor = Number(f.valor) || 0;
        if(f.status === 'Pago') total += valor;
        tbody.innerHTML += `
            <tr>
                <td>${escapeHtml(f.data || '-')}</td>
                <td>${escapeHtml(f.paciente || '-')}</td>
                <td>Sessão</td>
                <td>R$ ${valor.toFixed(2)}</td>
                <td><span class="status-pill ${f.status === 'Pago' ? 'is-paid' : 'is-pending'}">${escapeHtml(f.status || 'Pendente')}</span></td>
            </tr>
        `;
    });
    document.getElementById('count-financeiro').innerText = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Funções Blog
function criarPost() {
    const modal = abrirFormularioRapido('Novo artigo', '<label>Título<input id="post-title" required maxlength="120" placeholder="Título do artigo"></label><label>Conteúdo<textarea id="post-content" required minlength="20" placeholder="Escreva o conteúdo para o seu site..."></textarea></label>');
    modal.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const posts = readCollection('posts');
        posts.push({ titulo: modal.querySelector('#post-title').value.trim(), conteudo: modal.querySelector('#post-content').value.trim(), data: new Date().toLocaleDateString('pt-BR') });
        localStorage.setItem(storageKey('posts'), JSON.stringify(posts));
        fecharModalRapido(modal);
        renderizarBlog();
        mostrarToast('Artigo criado no seu rascunho.');
    });
}

function criarMaterial() {
    const modal = abrirFormularioRapido('Novo material', '<label>Nome do material<input id="material-title" required maxlength="100" placeholder="Ex.: Jogo das emoções"></label><label>Categoria<select id="material-category"><option>Leitura</option><option>TEA</option><option>Atenção</option></select></label><label>Descrição<textarea id="material-description" required minlength="10" placeholder="Objetivo e aplicação..."></textarea></label>');
    modal.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const material = { titulo: modal.querySelector('#material-title').value.trim(), categoria: modal.querySelector('#material-category').value, descricao: modal.querySelector('#material-description').value.trim() };
        const materiais = readCollection('materiais');
        materiais.push(material);
        localStorage.setItem(storageKey('materiais'), JSON.stringify(materiais));
        fecharModalRapido(modal);
        renderizarMateriais();
        mostrarToast('Material salvo na biblioteca.');
    });
}

function renderizarMateriais() {
    const grid = document.querySelector('.library-grid');
    if (!grid) return;
    grid.querySelectorAll('.custom-material').forEach(card => card.remove());
    readCollection('materiais').forEach(material => {
        const card = document.createElement('article');
        card.className = 'material-card custom-material';
        card.innerHTML = `<div class="material-cover cover-sky"><i class="fas fa-file-circle-plus"></i></div><div class="material-content"><span>${escapeHtml(material.categoria)}</span><h3>${escapeHtml(material.titulo)}</h3><p>${escapeHtml(material.descricao)}</p><button class="text-button" type="button" onclick="mostrarToast('Material aberto para consulta.')">Abrir material <i class="fas fa-arrow-right"></i></button></div>`;
        grid.appendChild(card);
    });
}

function renderizarBlog() {
    const posts = readCollection('posts');
    const div = document.getElementById('lista-posts');
    div.innerHTML = '';
    posts.forEach(p => {
        div.innerHTML += `
            <div class="post-card">
                <h3>${escapeHtml(p.titulo)}</h3>
                <p>${escapeHtml(String(p.conteudo).substring(0, 100))}...</p>
                <small>${escapeHtml(p.data)}</small>
            </div>
        `;
    });
}

// Utilitários
function abrirModalPaciente() {
    document.getElementById('modal-paciente').style.display = 'flex';
}

function abrirModalSessao(data) {
    const modal = document.getElementById('modal-sessao');
    const campoData = document.getElementById('sessao-data');
    if (campoData) campoData.value = data || new Date().toISOString().split('T')[0];
    const modalTitle = document.querySelector('#modal-sessao h3');
    if (modalTitle) modalTitle.textContent = data ? `Agendar em ${formatDate(data)}` : 'Agendar sessão';
    if (modal) modal.style.display = 'flex';
}

function fecharModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.style.display = 'none';
}

function readCollection(key) {
    try {
        const value = JSON.parse(localStorage.getItem(storageKey(key)) || '[]');
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

function storageKey(key) {
    return `gestpsi:${currentUserId || 'anonymous'}:${key}`;
}

function formatDate(value) {
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pt-BR');
}

function bindGlobalEvents() {
    document.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => {
        document.querySelectorAll('.chip').forEach(item => item.classList.remove('active'));
        chip.classList.add('active');
        filtrarBiblioteca(chip.textContent.trim());
    }));
    document.querySelector('.library-search input')?.addEventListener('input', event => filtrarBiblioteca(event.target.value));
    document.querySelector('.settings-form')?.addEventListener('submit', event => {
        event.preventDefault();
        const fields = [...event.currentTarget.querySelectorAll('input, textarea')];
        localStorage.setItem(storageKey('perfil'), JSON.stringify(fields.map(field => field.value)));
        mostrarToast('Perfil profissional atualizado.');
    });
    document.querySelectorAll('.modal').forEach(modal => modal.addEventListener('click', event => {
        if (event.target === modal) modal.style.display = 'none';
    }));
}

function bindCharts() {
    document.querySelectorAll('.chart-period').forEach(button => button.addEventListener('click', () => {
        document.querySelectorAll('.chart-period').forEach(item => item.classList.remove('active'));
        button.classList.add('active');
        renderizarGraficos(button.dataset.chartPeriod);
    }));
    window.addEventListener('resize', () => renderizarGraficos(document.querySelector('.chart-period.active')?.dataset.chartPeriod || 'week'));
}

function renderizarGraficos(period) {
    const canvas = document.getElementById('sessions-chart');
    if (!canvas) return;
    const context = canvas.getContext('2d');
    const width = canvas.clientWidth || 620;
    const height = canvas.clientHeight || 230;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.scale(ratio, ratio);
    context.clearRect(0, 0, width, height);
    const values = period === 'month' ? [2, 4, 3, 5, 4, 7, 6, 8, 5, 9, 7, 8] : [3, 5, 4, 7, 5, 8, 6];
    const labels = period === 'month' ? ['01', '04', '07', '10', '13', '16', '19', '22', '25', '28', '30', 'Hoje'] : ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Hoje'];
    const padding = { top: 18, right: 12, bottom: 30, left: 28 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const max = Math.max(...values, 8);
    context.font = '11px Avenir Next, sans-serif';
    context.strokeStyle = '#e1e1e1';
    context.fillStyle = '#767676';
    context.lineWidth = 1;
    for (let step = 0; step <= 4; step += 1) {
        const y = padding.top + plotHeight - (step / 4) * plotHeight;
        context.beginPath(); context.moveTo(padding.left, y); context.lineTo(width - padding.right, y); context.stroke();
        context.fillText(String(Math.round((step / 4) * max)), 4, y + 4);
    }
    const points = values.map((value, index) => ({ x: padding.left + (index / (values.length - 1)) * plotWidth, y: padding.top + plotHeight - (value / max) * plotHeight }));
    const gradient = context.createLinearGradient(0, padding.top, 0, height);
    gradient.addColorStop(0, 'rgba(17, 17, 17, .18)'); gradient.addColorStop(1, 'rgba(17, 17, 17, 0)');
    const lastPoint = points[points.length - 1];
    context.beginPath(); context.moveTo(points[0].x, height - padding.bottom); points.forEach(point => context.lineTo(point.x, point.y)); context.lineTo(lastPoint.x, height - padding.bottom); context.closePath(); context.fillStyle = gradient; context.fill();
    context.beginPath(); points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)); context.strokeStyle = '#4b5158'; context.lineWidth = 2.5; context.stroke();
    points.forEach((point, index) => { context.beginPath(); context.arc(point.x, point.y, 3.5, 0, Math.PI * 2); context.fillStyle = '#4b5158'; context.fill(); context.fillStyle = '#767676'; context.fillText(labels[index], point.x - 10, height - 8); });
    canvas.onmousemove = event => { const bounds = canvas.getBoundingClientRect(); const nearest = points.reduce((best, point, index) => Math.abs(point.x - (event.clientX - bounds.left)) < Math.abs(points[best].x - (event.clientX - bounds.left)) ? index : best, 0); const tooltip = document.getElementById('sessions-tooltip'); tooltip.textContent = `${labels[nearest]}: ${values[nearest]} atendimentos`; tooltip.style.left = `${points[nearest].x}px`; tooltip.style.top = `${points[nearest].y}px`; tooltip.classList.add('visible'); };
    canvas.onmouseleave = () => document.getElementById('sessions-tooltip').classList.remove('visible');
    const financial = readCollection('financeiro');
    const received = financial.filter(item => item.status === 'Pago').reduce((sum, item) => sum + (Number(item.valor) || 0), 0);
    const pending = financial.filter(item => item.status !== 'Pago').reduce((sum, item) => sum + (Number(item.valor) || 0), 0);
    const total = received + pending; const percent = total ? Math.round((received / total) * 100) : 0;
    document.getElementById('finance-percent').textContent = `${percent}%`; document.getElementById('received-total').textContent = formatCurrency(received); document.getElementById('pending-total').textContent = formatCurrency(pending); document.getElementById('finance-donut').style.setProperty('--received', `${percent}%`);
}

function formatCurrency(value) { return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }

function abrirFormularioRapido(title, fields) {
    const modal = document.createElement('div');
    modal.className = 'modal quick-modal';
    modal.innerHTML = `<div class="modal-content"><div class="modal-heading"><div><p class="eyebrow">Gestpsi</p><h3>${escapeHtml(title)}</h3></div><button class="modal-close" type="button" aria-label="Fechar"><i class="fas fa-xmark"></i></button></div><form>${fields}<div class="modal-actions"><button class="btn-primary" type="submit">Salvar registro</button><button class="btn-secondary" type="button">Cancelar</button></div></form></div>`;
    document.body.appendChild(modal);
    modal.style.display = 'flex';
    modal.querySelector('.modal-close').addEventListener('click', () => fecharModalRapido(modal));
    modal.querySelector('.btn-secondary').addEventListener('click', () => fecharModalRapido(modal));
    modal.addEventListener('click', event => { if (event.target === modal) fecharModalRapido(modal); });
    return modal;
}

function fecharModalRapido(modal) {
    modal.remove();
}

function filtrarBiblioteca(filtro) {
    const query = String(filtro).toLowerCase().trim();
    const activeChip = document.querySelector('.chip.active')?.textContent.trim().toLowerCase() || 'todos';
    document.querySelectorAll('.material-card').forEach(card => {
        const matchesText = !query || activeChip === query || card.textContent.toLowerCase().includes(query);
        const matchesCategory = activeChip === 'todos' || card.textContent.toLowerCase().includes(activeChip);
        card.hidden = !(matchesText && matchesCategory);
    });
}

function mostrarToast(message, type = 'success') {
    let toast = document.getElementById('app-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'app-toast';
        toast.setAttribute('role', 'status');
        document.body.appendChild(toast);
    }
    toast.className = `toast ${type}`;
    toast.innerHTML = `<i class="fas ${type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check'}"></i><span>${escapeHtml(message)}</span>`;
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => { toast.classList.remove('visible'); }, 3200);
    requestAnimationFrame(() => toast.classList.add('visible'));
}