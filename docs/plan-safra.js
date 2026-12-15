// Planejamento de Safra (escritório, tela larga). Carregado só quando o módulo é aberto.
// Dados: planSafras/{safra} · planSafras/{safra}/cenarios/{cenário} · .../cenarios/{cenário}/fazendas/{fazenda}
import { collection, getDocs, doc, getDoc, setDoc, deleteDoc, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { CULTURAS, PRINCIPAIS, ROTACAO, CATEGORIAS, DEFENSIVOS, POSICIONAMENTOS, UNIDADES, calcularFazenda, consolidar, normTxt, migrar, ehPrincipal, principalVazia } from "./plan-safra-calc.js?v=4";

let C = null;          // contexto do escritório (db, fazendas, permissões)
let EL = null;         // contêiner da tela
const S = { safras: [], safraId: null, cenarios: [], cenId: null, docs: {}, aba: "painel", fid: null, catalogo: [], talhoesApp: {}, undo: [], filtroCat: "", busca: "", buscaTal: "", metrica: "resultado", ordem: null, filtroFaz: "todas", buscaPr: "", catPr: "", todosCen: false, cultP: "Soja", cultComp: "Soja", ver2: null };
let grafPainel = null;

// ---------- formatação ----------
const esc = t => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const fN = (v, d = 2, min = d) => num(v).toLocaleString("pt-BR", { minimumFractionDigits: min, maximumFractionDigits: d });
const fR = v => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fR0 = v => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const fPct = v => (num(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
const fIn = v => v == null || v === "" ? "" : num(v).toLocaleString("pt-BR", { maximumFractionDigits: 4 }); // valor dentro de célula editável
// número digitado no padrão brasileiro: "1.234,56", "0,048", "3.000" (= três mil) ou "0.048"
const parse = s => { s = String(s ?? "").trim().replace(/\s|R\$|%/g, ""); if(!s) return 0;
  if(s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if(/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const x = Number(s); return Number.isFinite(x) ? x : 0; };
const novoId = () => Math.random().toString(36).slice(2, 10);
const nomeFaz = fid => C.FAZENDAS[fid] || fid;
const curtoFaz = fid => nomeFaz(fid).replace(/^Fazenda\s+/, "");
const podeEditar = fid => C.isAdmin || C.fazendasPermitidas.includes(fid);

// ---------- banco ----------
const refSafra = s => doc(C.db, "planSafras", s);
const refCen = (s, c) => doc(C.db, "planSafras", s, "cenarios", c);
const refFaz = (s, c, f) => doc(C.db, "planSafras", s, "cenarios", c, "fazendas", f);
const cenAtual = () => S.cenarios.find(c => c.id === S.cenId);
const docsCen = c => S.docs[c || S.cenId] || {};
const fidsCen = c => Object.keys(docsCen(c)).sort((a, b) => nomeFaz(a).localeCompare(nomeFaz(b), "pt-BR"));
const dadoAtual = () => docsCen()[S.fid];

const salvando = {};
function marcarSalvo(txt){ const el = EL.querySelector("#psStatus"); if(el) el.textContent = txt; }
function agendarSalvar(cenId, fid){
  const k = cenId + "/" + fid;
  clearTimeout(salvando[k]); marcarSalvo("Salvando…");
  salvando[k] = setTimeout(async () => {
    delete salvando[k];
    const d = S.docs[cenId]?.[fid]; if(!d) return;
    try{ await setDoc(refFaz(S.safraId, cenId, fid), { ...d, fazenda: fid, atualizadoEm: serverTimestamp(), atualizadoPor: C.usuario }); if(!Object.keys(salvando).length) marcarSalvo("Tudo salvo ✓"); }
    catch(e){ marcarSalvo("⚠ Não salvou"); C.alertaErro(e); }
  }, 700);
}
// guarda o estado antes de cada mudança, para o "Desfazer"
function antesDeMudar(cenId, fid){
  S.undo.push({ cenId, fid, json: JSON.stringify(S.docs[cenId]?.[fid] ?? null) });
  if(S.undo.length > 60) S.undo.shift();
  const b = EL.querySelector("#psDesfazer"); if(b) b.disabled = false;
}
async function desfazer(){
  const u = S.undo.pop(); if(!u) return;
  const d = JSON.parse(u.json);
  if(d){ (S.docs[u.cenId] ||= {})[u.fid] = migrar(d); agendarSalvar(u.cenId, u.fid); }
  else { delete S.docs[u.cenId]?.[u.fid]; try{ await deleteDoc(refFaz(S.safraId, u.cenId, u.fid)); }catch(e){ C.alertaErro(e); } }
  desenharAba();
}

async function carregarSafras(){
  const s = await getDocs(collection(C.db, "planSafras"));
  S.safras = []; s.forEach(d => S.safras.push({ id: d.id, ...d.data() }));
  S.safras.sort((a, b) => String(b.inicio || b.id).localeCompare(String(a.inicio || a.id)));
  if(!S.safras.find(x => x.id === S.safraId)) S.safraId = S.safras[0]?.id || null;
}
async function carregarCenarios(){
  S.cenarios = []; S.docs = {};
  if(!S.safraId) return;
  const s = await getDocs(collection(C.db, "planSafras", S.safraId, "cenarios"));
  s.forEach(d => S.cenarios.push({ id: d.id, ...d.data() }));
  S.cenarios.sort((a, b) => num(a.ordem) - num(b.ordem) || String(a.nome).localeCompare(String(b.nome)));
  // cada fazenda é lida sozinha: um gestor só enxerga as fazendas dele
  await Promise.all(S.cenarios.flatMap(c => C.fazendasPermitidas.map(async f => {
    try{ const d = await getDoc(refFaz(S.safraId, c.id, f)); if(d.exists()){ const v = migrar(d.data()); delete v.atualizadoEm; (S.docs[c.id] ||= {})[f] = v; } }catch(e){}
  })));
  if(!S.cenarios.find(c => c.id === S.cenId)) S.cenId = S.cenarios[0]?.id || null;
  const fids = fidsCen(); if(!fids.includes(S.fid)) S.fid = fids[0] || null;
}
async function carregarCatalogo(){
  try{ const s = await getDocs(collection(C.db, "produtos")); S.catalogo = []; s.forEach(d => { const v = d.data(); if(v.ativo !== false && v.nome) S.catalogo.push({ id: d.id, ...v }); });
    S.catalogo.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")); }catch(e){ S.catalogo = []; }
}

// ---------- casca da tela ----------
const CSS = `
#view-pss .ps-top{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:14px}
#view-pss .ps-top .campo{display:flex;flex-direction:column}
#view-pss .ps-top select{min-width:150px}
#view-pss .ps-desc{color:var(--text-mute);font-size:13px;margin:-6px 0 12px}
#view-pss .ps-abas{display:flex;gap:4px;border-bottom:1px solid var(--border-strong);margin-bottom:16px}
#view-pss .ps-abas button{background:none;border:none;padding:9px 16px;font-size:14px;color:var(--text-soft);border-bottom:2px solid transparent;margin-bottom:-1px}
#view-pss .ps-abas button.on{color:var(--rain);border-color:var(--rain);font-weight:600}
#view-pss .ps-status{margin-left:auto;font-size:12.5px;color:var(--text-mute)}
#view-pss .ps-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px;margin-bottom:16px}
#view-pss .ps-card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:14px 16px}
#view-pss .ps-card h4{font-family:var(--font-display);font-size:15px;margin-bottom:8px;display:flex;justify-content:space-between}
#view-pss .ps-card .lin{display:flex;justify-content:space-between;font-size:13px;padding:3px 0;border-bottom:1px dashed var(--border)}
#view-pss .ps-card .lin:last-child{border:none}
#view-pss .ps-card .lin span:first-child{color:var(--text-soft)}
#view-pss .ps-card .res{font-size:20px;font-weight:700;font-family:var(--font-display);margin-top:8px}
#view-pss .pos{color:#15803D}#view-pss .neg{color:#B91C1C}
#view-pss table.ps td,#view-pss table.ps th{padding:5px 8px;border-bottom:1px solid var(--border);white-space:nowrap}
#view-pss table.ps td.num,#view-pss table.ps th.num{text-align:right}
#view-pss table.ps tr.sub td{background:#F1F5F9;font-weight:600}
#view-pss table.ps tr.cat td{background:#E0ECF7;font-weight:700;color:#0B2540}
#view-pss table.ps tfoot td{background:#0B2540;color:#fff;font-weight:700;position:sticky;bottom:0}
#view-pss table.ps th.grp{text-align:center;background:#DCE6F2}
#view-pss .cel{border:1px solid transparent;background:transparent;border-radius:6px;padding:4px 6px;width:100%;min-width:60px;font-size:13px}
#view-pss .cel:hover{border-color:var(--border-strong);background:#fff}
#view-pss .cel:focus{border-color:var(--rain);background:#fff}
#view-pss input.cel.n{text-align:right;width:80px}
#view-pss select.cel{padding:3px 4px;width:auto;min-width:112px}
#view-pss select.cel.un{min-width:62px}
#view-pss select.cel.var{min-width:140px;max-width:170px}
#view-pss .ps-acoes{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
#view-pss .icone{background:none;border:none;font-size:15px;padding:2px 6px;border-radius:6px;opacity:.65}
#view-pss .icone:hover{opacity:1;background:#F1F5F9}
#view-pss .ps-lado{display:flex;flex-direction:column-reverse;gap:12px}
#view-pss #psResumoTal{display:flex;gap:12px;flex-wrap:wrap}
#view-pss #psResumoTal .painel{margin:0;min-width:260px}
#view-pss .ps-faz{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
#view-pss .ps-faz button{border:1px solid var(--border-strong);background:#fff;border-radius:99px;padding:6px 14px;font-size:13px}
#view-pss .ps-faz button.on{background:#0B2540;color:#fff;border-color:#0B2540}
#view-pss .ps-modal{position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:50}
#view-pss .ps-modal>div{background:#fff;border-radius:14px;padding:20px 22px;width:440px;max-width:94vw}
#view-pss .ps-modal h3{margin-bottom:12px}
#view-pss .ps-modal .campo{margin-bottom:10px}
#view-pss .ps-modal input,#view-pss .ps-modal select,#view-pss .ps-modal textarea{width:100%}
#view-pss .ps-modal textarea{border:1px solid var(--border-strong);border-radius:8px;padding:8px;font-family:inherit;min-height:70px}
#view-pss .ps-nota{font-size:12px;color:var(--text-mute);margin-top:6px}
`;

export async function abrir(el, ctx){
  C = ctx; EL = el;
  if(!document.getElementById("psCss")){ const st = document.createElement("style"); st.id = "psCss"; st.textContent = CSS; document.head.appendChild(st); }
  EL.innerHTML = "<div class='vazio'>Carregando o planejamento…</div>";
  try{
    await Promise.all([carregarSafras(), carregarCatalogo()]);
    await carregarCenarios();
  }catch(e){
    EL.innerHTML = `<div class="aviso">Não foi possível ler o planejamento (${esc(e.code || e.message)}). Confira se as regras novas do Firestore foram publicadas.</div>`; return;
  }
  desenharCasca();
}

function desenharCasca(){
  const cen = cenAtual();
  EL.innerHTML = `
    <div class="ps-top">
      <div class="campo"><label>Safra</label><select id="psSafra">${S.safras.map(s => `<option value="${s.id}"${s.id === S.safraId ? " selected" : ""}>${esc(s.nome || s.id)}</option>`).join("") || "<option value=''>—</option>"}</select></div>
      <button class="btn sec" id="psNovaSafra">+ Safra</button>${D("**Safra** = ano agrícola de 01/07 a 30/06 (ex.: 2027/28).\nCrie uma safra nova para planejar o ano seguinte. Cada safra tem os seus cenários.")}
      <div class="campo"><label>Cenário</label><select id="psCen">${S.cenarios.map(c => `<option value="${c.id}"${c.id === S.cenId ? " selected" : ""}>${esc(c.nome)}</option>`).join("") || "<option value=''>—</option>"}</select></div>
      <button class="btn sec" id="psNovoCen"${S.safraId ? "" : " disabled"}>+ Cenário</button>
      <button class="btn sec" id="psDupCen"${cen ? "" : " disabled"}>⧉ Duplicar cenário</button>
      <button class="btn sec" id="psEdCen"${cen ? "" : " disabled"}>✏️ Editar</button>${D("**Cenário** = uma versão do planejamento (ex.: Cenário 1 com mais soja, Cenário 2 com mais milho).\n**Duplicar** copia tudo (talhões, protocolos, preços) para você mudar só o que quer comparar.\nO Painel compara os cenários lado a lado.")}
      ${C.isAdmin && cen ? `<button class="btn sec" id="psExcCen" style="color:#B91C1C">🗑️ Excluir cenário</button>` : ""}
      <button class="btn sec" id="psDesfazer"${S.undo.length ? "" : " disabled"} title="Desfaz a última alteração">↶ Desfazer</button>
      <span class="ps-status" id="psStatus"></span>${D("Tudo é salvo sozinho poucos segundos depois de cada mudança. **Desfazer** volta a última alteração feita nesta tela.")}
    </div>
    ${cen?.descricao ? `<div class="ps-desc">${esc(cen.descricao)}</div>` : ""}
    <div class="ps-abas">${[["painel", "📊 Painel da Safra"], ["param", "⚙️ Parâmetros"], ["talhoes", "🗺️ Talhões e uso"], ["protocolo", "🧪 Protocolo de insumos"], ["precos", "💲 Preços"], ["necessidade", "📦 Necessidade de insumos"]].map(([k, t]) => `<button data-aba="${k}" class="${S.aba === k ? "on" : ""}">${t}</button>`).join("")}</div>
    <div id="psCorpo"></div>`;
  EL.querySelector("#psSafra").onchange = async e => { S.safraId = e.target.value; S.undo = []; EL.querySelector("#psCorpo").innerHTML = "<div class='vazio'>Carregando…</div>"; await carregarCenarios(); desenharCasca(); };
  EL.querySelector("#psCen").onchange = e => { S.cenId = e.target.value; const f = fidsCen(); if(!f.includes(S.fid)) S.fid = f[0] || null; desenharCasca(); };
  EL.querySelector("#psNovaSafra").onclick = novaSafra;
  EL.querySelector("#psNovoCen").onclick = () => editarCenario(null);
  EL.querySelector("#psEdCen").onclick = () => editarCenario(cen);
  EL.querySelector("#psDupCen").onclick = duplicarCenario;
  EL.querySelector("#psExcCen") && (EL.querySelector("#psExcCen").onclick = excluirCenario);
  EL.querySelector("#psDesfazer").onclick = desfazer;
  EL.querySelectorAll("[data-aba]").forEach(b => b.onclick = () => { S.aba = b.dataset.aba; EL.querySelectorAll("[data-aba]").forEach(x => x.classList.toggle("on", x === b)); desenharAba(); });
  desenharAba();
}

function desenharAba(){
  const corpo = EL.querySelector("#psCorpo"); if(!corpo) return;
  const b = EL.querySelector("#psDesfazer"); if(b) b.disabled = !S.undo.length;
  if(grafPainel){ grafPainel.destroy(); grafPainel = null; }
  if(!S.safraId){ corpo.innerHTML = "<div class='vazio'>Nenhuma safra cadastrada. Use “+ Safra” para começar.</div>"; return; }
  if(!S.cenId){ corpo.innerHTML = "<div class='vazio'>Esta safra ainda não tem cenários. Use “+ Cenário”.</div>"; return; }
  if(S.aba === "painel") return desenharPainel(corpo);
  if(S.aba === "param") return desenharParametros(corpo);
  if(S.aba === "talhoes") return desenharTalhoes(corpo);
  if(S.aba === "protocolo") return desenharProtocolo(corpo);
  if(S.aba === "precos") return desenharPrecos(corpo);
  if(S.aba === "necessidade") return desenharNecessidade(corpo);
}

// ---------- formulários (modal) ----------
function formulario(titulo, campos, aoSalvar){
  const m = document.createElement("div"); m.className = "ps-modal";
  m.innerHTML = `<div><h3>${esc(titulo)}</h3>${campos.map(c => `<div class="campo"><label>${esc(c.rot)}</label>${
    c.tipo === "select" ? `<select data-k="${c.k}">${c.opcoes.map(([v, t]) => `<option value="${esc(v)}"${v === c.v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
    : c.tipo === "area" ? `<textarea data-k="${c.k}">${esc(c.v || "")}</textarea>`
    : `<input data-k="${c.k}" type="${c.tipo || "text"}" value="${esc(c.v ?? "")}">`}</div>`).join("")}
    <div class="err" id="psFormErr"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px"><button class="btn sec" data-x>Cancelar</button><button class="btn" data-ok>Salvar</button></div></div>`;
  EL.appendChild(m);
  m.querySelector("[data-x]").onclick = () => m.remove();
  m.querySelector("[data-ok]").onclick = async () => {
    const v = {}; m.querySelectorAll("[data-k]").forEach(i => v[i.dataset.k] = i.value.trim());
    const bt = m.querySelector("[data-ok]"); bt.disabled = true;
    try{ const erro = await aoSalvar(v); if(erro){ m.querySelector("#psFormErr").textContent = erro; bt.disabled = false; return; } m.remove(); }
    catch(e){ bt.disabled = false; m.querySelector("#psFormErr").textContent = e.code === "permission-denied" ? "Sem permissão (regras do Firestore)." : (e.message || "Erro ao salvar."); }
  };
  m.querySelector("[data-k]")?.focus();
}
function novaSafra(){
  const a = new Date().getFullYear() + (new Date().getMonth() >= 6 ? 1 : 0);
  formulario("Nova safra", [{ k: "nome", rot: "Nome", v: `${a}/${String(a + 1).slice(2)}` }, { k: "inicio", rot: "Início", tipo: "date", v: `${a}-07-01` }, { k: "fim", rot: "Fim", tipo: "date", v: `${a + 1}-06-30` }], async v => {
    if(!v.nome) return "Dê um nome à safra.";
    const id = v.nome.replace(/[^0-9A-Za-z]+/g, "-");
    if(S.safras.find(s => s.id === id)) return "Já existe uma safra com esse nome.";
    await setDoc(refSafra(id), { nome: v.nome, inicio: v.inicio || null, fim: v.fim || null, criadoEm: serverTimestamp(), criadoPor: C.usuario });
    S.safraId = id; await carregarSafras(); await carregarCenarios(); desenharCasca();
  });
}
function editarCenario(cen){
  formulario(cen ? "Editar cenário" : "Novo cenário", [{ k: "nome", rot: "Nome", v: cen?.nome || `Cenário ${S.cenarios.length + 1}` }, { k: "descricao", rot: "Descrição", tipo: "area", v: cen?.descricao || "" }], async v => {
    if(!v.nome) return "Dê um nome ao cenário.";
    const id = cen?.id || "c" + novoId();
    const dados = { nome: v.nome, descricao: v.descricao || "", ordem: cen?.ordem ?? (Math.max(0, ...S.cenarios.map(c => num(c.ordem))) + 1) };
    await setDoc(refCen(S.safraId, id), dados, { merge: true });
    if(cen) Object.assign(cen, dados); else { S.cenarios.push({ id, ...dados }); S.cenId = id; S.docs[id] = {}; }
    desenharCasca();
  });
}
function duplicarCenario(){
  const cen = cenAtual(); if(!cen) return;
  formulario("Duplicar cenário", [{ k: "nome", rot: "Nome do novo cenário", v: `${cen.nome} (cópia)` }, { k: "descricao", rot: "Descrição", tipo: "area", v: cen.descricao || "" }], async v => {
    if(!v.nome) return "Dê um nome ao cenário.";
    const id = "c" + novoId(), b = writeBatch(C.db);
    const dados = { nome: v.nome, descricao: v.descricao || "", ordem: Math.max(0, ...S.cenarios.map(c => num(c.ordem))) + 1 };
    b.set(refCen(S.safraId, id), dados);
    const copia = {};
    Object.entries(docsCen()).forEach(([f, d]) => { copia[f] = JSON.parse(JSON.stringify(d)); b.set(refFaz(S.safraId, id, f), { ...copia[f], atualizadoEm: serverTimestamp(), atualizadoPor: C.usuario }); });
    await b.commit();
    S.cenarios.push({ id, ...dados }); S.docs[id] = copia; S.cenId = id; desenharCasca();
  });
}
async function excluirCenario(){
  const cen = cenAtual(); if(!cen) return;
  if(!confirm(`Excluir o ${cen.nome} com o planejamento de todas as fazendas? Não dá para desfazer.`)) return;
  try{
    const s = await getDocs(collection(C.db, "planSafras", S.safraId, "cenarios", cen.id, "fazendas"));
    const b = writeBatch(C.db); s.forEach(d => b.delete(d.ref)); b.delete(refCen(S.safraId, cen.id)); await b.commit();
    S.cenarios = S.cenarios.filter(c => c !== cen); delete S.docs[cen.id]; S.cenId = S.cenarios[0]?.id || null; S.undo = [];
    desenharCasca();
  }catch(e){ C.alertaErro(e); }
}

// ---------- seletor de fazenda (abas de parâmetros/talhões/protocolo) ----------
function seletorFazendas(){
  const fids = fidsCen();
  const faltam = C.fazendasPermitidas.filter(f => !fids.includes(f));
  return `<div class="ps-faz">${fids.map(f => `<button data-faz="${f}" class="${f === S.fid ? "on" : ""}">${esc(curtoFaz(f))}</button>`).join("")}
    ${faltam.length ? `<select id="psAddFaz" class="cel" style="width:auto;border:1px dashed var(--border-strong)"><option value="">+ Incluir fazenda…</option>${faltam.map(f => `<option value="${f}">${esc(nomeFaz(f))}</option>`).join("")}</select>` : ""}</div>`;
}
function ligarSeletor(corpo){
  corpo.querySelectorAll("[data-faz]").forEach(b => b.onclick = () => { S.fid = b.dataset.faz; S.ordem = null; desenharAba(); });
  const add = corpo.querySelector("#psAddFaz");
  if(add) add.onchange = () => {
    const f = add.value; if(!f) return;
    S.cenarios.forEach(c => { if(!docsCen(c.id)[f]){ antesDeMudar(c.id, f); (S.docs[c.id] ||= {})[f] = docVazio(); agendarSalvar(c.id, f); } });
    S.fid = f; desenharAba();
  };
}
function docVazio(){
  return migrar({ params: { depreciacao: 0, impostosPct: 2.05, perdasPct: 3 },
    principais: Object.fromEntries(PRINCIPAIS.map(c => [c, principalVazia()])),
    culturas: Object.fromEntries(ROTACAO.map(c => [c, { unidade: c === "Sorgo" || c === "Milheto" ? "sc" : c === "Pasto" ? "ha" : "t", prod: 0, preco: 0, custoHa: 0 }])),
    usos: [] });
}

// ============================ PAINEL ============================
const cultCurta = c => c === "Milho safrinha" ? "Milho safrinha" : c;
function blocoPrincipal(c, x, mostrarNome){
  if(!x.area) return "";
  return `${mostrarNome ? `<div class="lin" style="border:none;padding-top:8px"><b>${esc(cultCurta(c))}</b><b>${fN(x.area)} ha</b></div>` : `<div class="lin"><span>Área de ${esc(c.toLowerCase())}</span><b>${fN(x.area)} ha</b></div>`}
    <div class="lin"><span>Insumos${D("Soma do protocolo de insumos da cultura (aba Protocolo), por hectare e em sacas por hectare.")}</span><b>${fR(x.insumosHa)}/ha · ${fN(x.insumosSc, 1, 1)} sc/ha</b></div>
    <div class="lin"><span>Custo direto por saca${D("Custo direto por hectare (insumos + manutenção + mão de obra + outros custos) ÷ produtividade meta.")}</span><b>${fR(x.custoSaca)}</b></div>
    <div class="lin"><span>Ponto de equilíbrio${D("Quantas sacas por hectare pagam o custo direto, com o preço da cultura. Abaixo disso a cultura dá prejuízo.")}</span><b>${fN(x.pontoEquilibrio, 1, 1)} sc/ha</b></div>
    <div class="lin"><span>Margem direta${D("Receita (área × produtividade × preço) menos o custo direto. Ainda não desconta impostos nem depreciação.")}</span><b class="${x.margem >= 0 ? "pos" : "neg"}">${fR0(x.margem)} (${fPct(x.margemPct)})</b></div>`;
}
function desenharPainel(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = seletorFazendas() + "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return ligarSeletor(corpo); }
  const res = Object.fromEntries(fids.map(f => [f, calcularFazenda(docsCen()[f])]));
  const tot = consolidar(Object.values(res));
  const ativas = PRINCIPAIS.filter(c => fids.some(f => res[f].principais[c].area));
  if(!ativas.includes(S.cultComp)) S.cultComp = ativas[0] || "Soja";
  const varias = ativas.length > 1;
  const card = (titulo, r, extra) => `<div class="ps-card"><h4><span>${esc(titulo)}</span><small class="mudo">${fN(r.areaTotal, 0)} ha${r.area2 ? ` · ${fN(r.area2, 0)} ha na 2ª safra` : ""}</small></h4>
    ${PRINCIPAIS.map(c => blocoPrincipal(c, r.principais[c], varias)).join("") || ""}
    ${extra || ""}
    <div class="res ${r.resultado >= 0 ? "pos" : "neg"}">${fR0(r.resultado)}</div><div class="mudo" style="font-size:12px">Resultado final${D("Receita total − custo das culturas principais − custo das culturas de rotação − impostos sobre a receita − depreciação da safra.")}</div></div>`;
  const outrasTxt = r => r.culturas.filter(c => c.entra).map(c => `<div class="lin"><span>${esc(c.cultura)} (${fN(c.area, 0)} ha)</span><b>${c.consumoInterno ? `${fR(c.custoUnidade)}/${esc(c.unidade)}` : fR0(c.lucro)}</b></div>`).join("");
  const metricas = [["resultado", "Resultado final (R$)"]].concat(ativas.flatMap(c => [[`margem|${c}`, `Margem direta — ${c} (R$)`], [`custoDiretoHa|${c}`, `Custo direto — ${c} (R$/ha)`], [`insumosHa|${c}`, `Insumos — ${c} (R$/ha)`], [`custoSaca|${c}`, `Custo por saca — ${c} (R$/sc)`], [`area|${c}`, `Área — ${c} (ha)`]]));
  if(!metricas.find(m => m[0] === S.metrica)) S.metrica = "resultado";
  corpo.innerHTML = CU("Como usar o Painel", [
      "Os cartões mostram cada fazenda do cenário aberto e, no fim, o consolidado.",
      "Os números vêm das outras abas: área e cultura (Talhões e uso), preço e produtividade (Parâmetros), insumos (Protocolo e Preços).",
      "Para comparar alternativas, duplique o cenário, mude o que quiser e veja o gráfico <b>Comparativo entre cenários</b>.",
      "Passe o mouse no <b>ⓘ</b> ao lado de cada item para ver como ele é calculado."]) + `
    <div class="ps-cards">${fids.map(f => card(nomeFaz(f), res[f], outrasTxt(res[f]))).join("")}${fids.length > 1 ? card("Consolidado", tot) : ""}</div>
    <div class="painel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <h3>Comparativo entre cenários${D("Escolha ao lado o que comparar (resultado, margem, custo por saca, área…). Cada barra é um cenário desta safra.")}</h3>
      <select id="psMetrica">${metricas.map(([k, t]) => `<option value="${k}"${k === S.metrica ? " selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="grafico" style="height:300px"><canvas id="psGraf"></canvas></div></div>
    ${ativas.length ? `<div class="painel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <h3>Comparativo de custos de insumos — ${esc(S.cultComp)} · ${esc(cenAtual().nome)}${D("Gasto com cada grupo de insumos por fazenda, no cenário aberto. Use os botões ao lado para trocar a cultura.")}</h3>
      ${varias ? `<div class="ps-faz" style="margin:0">${ativas.map(c => `<button data-comp="${esc(c)}" class="${c === S.cultComp ? "on" : ""}">${esc(c)}</button>`).join("")}</div>` : ""}</div>
      ${tabelaComparativo(fids.filter(f => res[f].principais[S.cultComp].area), res, S.cultComp)}</div>` : ""}
    <div class="painel"><h3>Resultado por cultura — ${esc(cenAtual().nome)}${D("Receita, custo e lucro de cada cultura em cada fazenda. Culturas de consumo interno (silagem, toplage) mostram o custo por tonelada.")}</h3>${tabelaCulturas(fids, res)}</div>`;
  corpo.querySelector("#psMetrica").onchange = e => { S.metrica = e.target.value; graficoCenarios(); };
  corpo.querySelectorAll("[data-comp]").forEach(b => b.onclick = () => { S.cultComp = b.dataset.comp; desenharPainel(corpo); });
  graficoCenarios();
}
function graficoCenarios(){
  if(grafPainel){ grafPainel.destroy(); grafPainel = null; }
  const todos = [...new Set(S.cenarios.flatMap(c => fidsCen(c.id)))].sort((a, b) => nomeFaz(a).localeCompare(nomeFaz(b), "pt-BR"));
  const [mk, mc] = S.metrica.split("|");
  const met = r => mk === "resultado" ? r.resultado : r.principais[mc][mk];
  const somaveis = ["resultado", "margem", "area"].includes(mk);
  const labels = todos.map(curtoFaz).concat(todos.length > 1 ? ["Total"] : []);
  const CORES = ["#0369A1", "#F59E0B", "#15803D", "#7C3AED", "#BE123C"];
  const datasets = S.cenarios.map((c, i) => {
    const rs = todos.map(f => docsCen(c.id)[f] ? calcularFazenda(docsCen(c.id)[f]) : null);
    const totV = somaveis ? rs.reduce((s, r) => s + (r ? met(r) : 0), 0) : met(consolidar(rs));
    return { label: c.nome, data: rs.map(r => r ? Math.round(met(r) * 100) / 100 : null).concat(todos.length > 1 ? [Math.round(totV * 100) / 100] : []), backgroundColor: CORES[i % CORES.length], borderRadius: 4, maxBarThickness: 46 };
  });
  const moeda = mk !== "area";
  try{
    grafPainel = new Chart(EL.querySelector("#psGraf"), { type: "bar", data: { labels, datasets },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${moeda ? fR(c.raw) : fN(c.raw) + " ha"}` } } },
        scales: { y: { ticks: { callback: v => moeda ? fR0(v) : fN(v, 0) } }, x: { grid: { display: false } } } } });
  }catch(e){}
}
function tabelaComparativo(fids, res, cult){
  if(!fids.length) return "<div class='vazio'>Nenhuma fazenda com essa cultura neste cenário.</div>";
  const x = f => res[f].principais[cult];
  const grupos = fids.map(f => `<th class="grp" colspan="4">${esc(curtoFaz(f))}</th>`).join("");
  const sub = fids.map(() => `<th class="num">Total (R$)</th><th class="num">R$/ha</th><th class="num">sc/ha</th><th class="num">%</th>`).join("");
  const val = (f, total, base) => { const a = x(f).area, pr = x(f).preco; const rha = a ? total / a : 0; return `<td class="num">${fR(total)}</td><td class="num">${fR(rha)}</td><td class="num">${fN(pr ? rha / pr : 0, 1, 1)}</td><td class="num">${fPct(base ? total / base : 0)}</td>`; };
  const cat = (f, c) => x(f).porCat[c]?.total || 0;
  const def = f => DEFENSIVOS.reduce((s, c) => s + cat(f, c), 0);
  const linha = (rot, fv, base, cls) => `<tr class="${cls || ""}"><td>${rot}</td>${fids.map(f => val(f, fv(f), base(f))).join("")}</tr>`;
  return `<div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Insumos</th>${grupos}</tr><tr><th></th>${sub}</tr></thead><tbody>
    ${linha("Fertilizantes", f => cat(f, "Fertilizantes"), f => x(f).insumos)}
    ${fids.some(f => cat(f, "Corretivos")) ? linha("Corretivos", f => cat(f, "Corretivos"), f => x(f).insumos) : ""}
    ${linha("Sementes", f => cat(f, "Sementes"), f => x(f).insumos)}
    ${linha("Defensivos", def, f => x(f).insumos)}
    ${linha("Total insumos", f => x(f).insumos, f => x(f).insumos, "sub")}
    <tr class="cat"><td colspan="${1 + fids.length * 4}">Defensivos</td></tr>
    ${DEFENSIVOS.map(c => linha(c, f => cat(f, c), def)).join("")}
    ${linha("Total defensivos", def, def, "sub")}
  </tbody></table></div><div class="ps-nota">R$/ha = total ÷ área da cultura · sc/ha = R$/ha ÷ preço da cultura na fazenda · % = participação no total de insumos (ou no total de defensivos).</div>`;
}
function tabelaCulturas(fids, res){
  const rows = fids.map(f => {
    const r = res[f], d = docsCen()[f], p = d.params || {};
    let primeira = true; const nomeF = () => { const t = primeira ? esc(curtoFaz(f)) : ""; primeira = false; return t; };
    const ls = PRINCIPAIS.filter(c => r.principais[c].area).map(c => { const x = r.principais[c];
      return `<tr><td>${nomeF()}</td><td>${esc(c)}</td><td class="num">${fN(x.area)}</td><td class="num">${fN(x.prod, 1, 0)} sc/ha</td><td class="num">${fR(x.preco)}/sc</td><td class="num">${fR0(x.receita)}</td><td class="num">${fR0(x.custoDireto)}</td><td class="num ${x.margem >= 0 ? "pos" : "neg"}">${fR0(x.margem)}</td><td class="num">${fN(x.producao, 0)} sc</td><td class="num">${fR(x.custoSaca)}/sc</td></tr>`; })
      .concat(r.culturas.map(c => `<tr><td>${nomeF()}</td><td>${esc(c.cultura)}${c.entra ? "" : " <small class='mudo'>(fora da conta)</small>"}</td><td class="num">${fN(c.area)}</td><td class="num">${c.entra ? fN(c.prod, 1, 0) + " " + esc(c.unidade) + "/ha" : ""}</td><td class="num">${c.entra ? (c.preco ? fR(c.preco) + "/" + esc(c.unidade) : "consumo interno") : ""}</td><td class="num">${c.entra ? fR0(c.receita) : ""}</td><td class="num">${c.entra ? fR0(c.custo) : ""}</td><td class="num ${c.lucro >= 0 ? "pos" : "neg"}">${c.entra ? fR0(c.lucro) : ""}</td><td class="num">${c.entra ? fN(c.producao, 0) + " " + esc(c.unidade) : ""}</td><td class="num">${c.entra && c.prod ? fR(c.custoUnidade) + "/" + esc(c.unidade) : ""}</td></tr>`));
    ls.push(`<tr class="sub"><td>${nomeF()}</td><td>Impostos (${fN(p.impostosPct ?? 2.05, 2, 0)}%) e depreciação</td><td></td><td></td><td></td><td></td><td class="num">${fR0(r.impostos + r.depreciacao)}</td><td></td><td></td><td></td></tr>`);
    ls.push(`<tr class="sub"><td></td><td>Resultado final</td><td class="num">${fN(r.areaTotal)}</td><td></td><td></td><td class="num">${fR0(r.receitaTotal)}</td><td class="num">${fR0(r.custoPrincipais + r.custoOutras + r.impostos + r.depreciacao)}</td><td class="num ${r.resultado >= 0 ? "pos" : "neg"}">${fR0(r.resultado)}</td><td></td><td class="num">${fR(r.resultadoHa)}/ha</td></tr>`);
    return ls.join("");
  }).join("");
  return `<div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Fazenda</th><th>Cultura</th><th class="num">Área (ha)</th><th class="num">Produtividade</th><th class="num">Preço</th><th class="num">Receita</th><th class="num">Custo</th><th class="num">Lucro</th><th class="num">Produção</th><th class="num">Custo unitário</th></tr></thead><tbody>${rows}</tbody></table></div>
  <div class="ps-nota">Custo da soja e do milho safrinha = insumos + manutenção + mão de obra (sem depreciação). Culturas com custo e preço zerados (ex.: pasto) ficam fora da conta. Consumo interno mostra o custo por unidade produzida. Resultado por hectare usa a área física (a 2ª safra não soma área).</div>`;
}

// ============================ PARÂMETROS ============================
const D = t => window.dica ? window.dica(t) : "";
const CU = (t, itens) => window.comoUsar ? window.comoUsar(t, itens) : "";
const PARAMS = [["depreciacao", "Depreciação da safra (R$)", "Valor total da depreciação de máquinas e benfeitorias que cabe a esta safra. Entra só no resultado final."], ["impostosPct", "Impostos s/ receita (%)", "Percentual sobre a receita bruta (ex.: Funrural/Senar). Ex.: 2,05."], ["perdasPct", "Perdas nas compras (%)", "Margem somada à necessidade de insumos para cobrir sobras e perdas (aba Necessidade). Não muda o custo do planejamento."]];
const PARAMS_P = [["preco", "Preço (R$/sc)", "Preço de venda esperado da saca de 60 kg."], ["prod", "Produtividade meta (sc/ha)", "Sacas por hectare esperadas. Usada na receita, no custo por saca e no sc/ha dos insumos."], ["manutencao", "Manutenção de campo (R$/ha)", "Combustível, peças e manutenção das máquinas por hectare."], ["maoObra", "Mão de obra (R$/ha)", "Salários e encargos da equipe rateados por hectare."], ["outrosHa", "Outros custos (R$/ha)", "Tudo que não está no protocolo de insumos: colheita terceirizada, frete, secagem, arrendamento…"]];
function desenharParametros(corpo){
  const fids = fidsCen();
  const ed = f => podeEditar(f) ? "" : " disabled";
  corpo.innerHTML = seletorFazendas() + CU("Como usar os Parâmetros", [
      "<b>Culturas principais</b> (soja, milho safrinha, sorgo, milheto): preço, produtividade e custos por hectare. Os insumos delas ficam na aba Protocolo.",
      "<b>Parâmetros gerais</b>: depreciação, impostos e margem de perdas de cada fazenda.",
      "<b>Culturas de rotação</b> (silagem, toplage, capim, pasto): custo por hectare lançado direto. Preço 0 = consumo interno; custo e preço 0 = fica fora da conta.",
      "Os valores valem só para o cenário aberto. Para testar outro preço ou produtividade, duplique o cenário antes."]) + (fids.length ? `
    <div class="painel"><h3>Culturas principais — ${esc(cenAtual().nome)}</h3><div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Fazenda</th><th>Cultura</th>${PARAMS_P.map(([, t, d]) => `<th class="num">${t}${D(d)}</th>`).join("")}</tr></thead><tbody>
      ${fids.map(f => PRINCIPAIS.map((c, i) => `<tr><td>${i ? "" : `<b>${esc(nomeFaz(f))}</b>`}</td><td>${esc(c)}</td>${PARAMS_P.map(([k]) => `<td class="num"><input class="cel n" data-pp="${f}|${c}|${k}" value="${fIn(docsCen()[f].principais[c]?.[k])}"${ed(f)}></td>`).join("")}</tr>`).join("")).join("")}
    </tbody></table></div></div>
    <div class="painel"><h3>Parâmetros gerais por fazenda — ${esc(cenAtual().nome)}</h3><div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Fazenda</th>${PARAMS.map(([, t, d]) => `<th class="num">${t}${D(d)}</th>`).join("")}</tr></thead><tbody>
      ${fids.map(f => `<tr><td><b>${esc(nomeFaz(f))}</b></td>${PARAMS.map(([k]) => `<td class="num"><input class="cel n" style="width:120px" data-par="${f}|${k}" value="${fIn(docsCen()[f].params?.[k])}"${ed(f)}></td>`).join("")}</tr>`).join("")}
    </tbody></table></div></div>
    <div class="painel"><h3>Culturas de rotação — ${esc(curtoFaz(S.fid))}</h3><div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Cultura</th><th>Unidade${D("sc = sacas, t = toneladas, ha = só área (pasto).")}</th><th class="num">Produtividade/ha</th><th class="num">Preço (R$/un.)${D("Preço de venda por unidade. Deixe 0 se a produção é para consumo interno (silagem, toplage): aí entra só o custo e o painel mostra o custo por tonelada.")}</th><th class="num">Custo direto (R$/ha)${D("Custo total por hectare desta cultura (insumos + operações), lançado direto, sem protocolo.")}</th><th>Situação</th></tr></thead><tbody>
      ${ROTACAO.map(c => { const v = dadoAtual().culturas?.[c] || {}; const e = ed(S.fid);
        return `<tr><td><b>${c}</b></td><td><select class="cel un" data-cul="${c}|unidade"${e}>${["sc", "t", "ha"].map(u => `<option${u === (v.unidade || "t") ? " selected" : ""}>${u}</option>`).join("")}</select></td>
          <td class="num"><input class="cel n" data-cul="${c}|prod" value="${fIn(v.prod)}"${e}></td><td class="num"><input class="cel n" data-cul="${c}|preco" value="${fIn(v.preco)}"${e}></td>
          <td class="num"><input class="cel n" data-cul="${c}|custoHa" value="${fIn(v.custoHa)}"${e}></td><td data-sit="${c}">${situacaoCultura(v)}</td></tr>`; }).join("")}
    </tbody></table></div></div>` : "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>");
  ligarSeletor(corpo);
  corpo.querySelectorAll("[data-pp]").forEach(i => i.onchange = () => {
    const [f, c, k] = i.dataset.pp.split("|"); antesDeMudar(S.cenId, f);
    const P = docsCen()[f].principais[c] ||= principalVazia(); P[k] = parse(i.value); i.value = fIn(P[k]); agendarSalvar(S.cenId, f);
  });
  corpo.querySelectorAll("[data-par]").forEach(i => i.onchange = () => {
    const [f, k] = i.dataset.par.split("|"); antesDeMudar(S.cenId, f);
    (docsCen()[f].params ||= {})[k] = parse(i.value); i.value = fIn(docsCen()[f].params[k]); agendarSalvar(S.cenId, f);
  });
  corpo.querySelectorAll("[data-cul]").forEach(i => i.onchange = () => {
    const [c, k] = i.dataset.cul.split("|"); antesDeMudar(S.cenId, S.fid);
    const v = (dadoAtual().culturas ||= {})[c] ||= {};
    v[k] = k === "unidade" ? i.value : parse(i.value); if(k !== "unidade") i.value = fIn(v[k]);
    corpo.querySelector(`[data-sit="${c}"]`).innerHTML = situacaoCultura(v); agendarSalvar(S.cenId, S.fid);
  });
}
const situacaoCultura = v => !num(v.custoHa) && !num(v.preco) ? "<span class='tag'>fora da conta</span>" : !num(v.preco) ? "<span class='tag pend'>consumo interno</span>" : "<span class='tag ok'>venda</span>";

// ============================ TALHÕES E USO ============================
const sementesDe = (cid, f, cultura) => ehPrincipal(cultura) ? (docsCen(cid)[f].principais[PRINCIPAIS.find(p => normTxt(p) === normTxt(cultura))]?.protocolo || []).filter(l => l.categoria === "Sementes").map(l => l.produto) : [];
function selVariedade(cid, f, u, campoCult, campoVar, ed){
  const cult = u[campoCult], princ = ehPrincipal(cult), sem = sementesDe(cid, f, cult);
  return `<select class="cel var" data-uso="${cid}|${u.id}|${campoVar}"${princ && ed ? "" : " disabled"}><option value="">${princ ? "(1ª semente)" : "—"}</option>${sem.map(x => `<option${normTxt(x) === normTxt(u[campoVar]) ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
}
async function desenharTalhoes(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = seletorFazendas() + "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return ligarSeletor(corpo); }
  const f = S.fid, ed = podeEditar(f);
  if(!S.talhoesApp[f]){ try{ S.talhoesApp[f] = await C.listaTalhoes(f); }catch(e){ S.talhoesApp[f] = []; } }
  const cens = S.cenarios.filter(c => docsCen(c.id)[f]);
  const ver2 = S.ver2 ?? cens.some(c => docsCen(c.id)[f].usos.some(u => u.cultura2));
  // linhas = talhão + ordem dentro do talhão (um talhão dividido aparece em mais de uma linha)
  const chaves = []; const porCen = {};
  cens.forEach(c => {
    const cont = {}; porCen[c.id] = {};
    (docsCen(c.id)[f].usos || []).forEach(u => { const t = normTxt(u.talhao); const k = t + "#" + (cont[t] = (cont[t] || 0) + 1); porCen[c.id][k] = u; if(!chaves.find(x => x.k === k)) chaves.push({ k, talhao: u.talhao }); });
  });
  const q = normTxt(S.buscaTal);
  const lista = chaves.filter(x => !q || normTxt(x.talhao).includes(q))
    .sort((a, b) => String(a.talhao).localeCompare(String(b.talhao), "pt-BR", { numeric: true }) || a.k.localeCompare(b.k));
  const nCol = ver2 ? 5 : 3;
  const celulas = (c, x) => {
    const u = porCen[c.id][x.k]; const dis = ed ? "" : " disabled";
    if(!u) return `<td colspan="${nCol}" class="mudo" style="text-align:center">${ed ? `<button class="icone" data-poe="${c.id}|${esc(x.talhao)}" title="Incluir neste cenário">＋</button>` : ""}</td>`;
    return `<td class="num"><input class="cel n" style="width:72px" data-uso="${c.id}|${u.id}|areaHa" value="${fIn(u.areaHa)}"${dis}></td>
      <td><select class="cel" data-uso="${c.id}|${u.id}|cultura"${dis}>${CULTURAS.map(k => `<option${k === u.cultura ? " selected" : ""}>${k}</option>`).join("")}</select></td>
      <td>${selVariedade(c.id, f, u, "cultura", "variedade", ed)}</td>
      ${ver2 ? `<td><select class="cel" data-uso="${c.id}|${u.id}|cultura2"${dis}><option value="">—</option>${CULTURAS.filter(k => k !== "Soja").map(k => `<option${k === u.cultura2 ? " selected" : ""}>${k}</option>`).join("")}</select></td>
      <td>${selVariedade(c.id, f, u, "cultura2", "variedade2", ed)}</td>` : ""}`;
  };
  corpo.innerHTML = seletorFazendas() + CU("Como usar Talhões e uso", [
      "Cada linha é um talhão; cada bloco de colunas é um cenário. Mude área, cultura e variedade direto na tabela.",
      "<b>＋</b> numa célula vazia coloca o talhão naquele cenário. <b>🗑️</b> tira o talhão do planejamento.",
      "<b>⫽</b> divide o talhão em duas partes quando ele tem duas culturas lado a lado (ex.: metade soja, metade milho).",
      "Marque <b>Mostrar 2ª safra</b> para lançar milho safrinha, sorgo ou milheto depois da soja na mesma área.",
      "O resumo em cima mostra a área de cada cultura por cenário."]) + `
    <div class="ps-lado"><div>
      <div class="ps-acoes">
        <input id="psBuscaTal" placeholder="Buscar talhão…" value="${esc(S.buscaTal)}" style="width:200px">
        ${ed ? `<input id="psNovoTal" list="psListaTal" placeholder="Talhão para incluir" style="width:200px"><datalist id="psListaTal">${S.talhoesApp[f].map(t => `<option value="${esc(t.nome)}">${t.areaHa ? fN(t.areaHa) + " ha" : ""}</option>`).join("")}</datalist>
        <button class="btn sec" id="psAddTal">+ Incluir talhão</button>${D("Escolha um talhão do mapa da fazenda. Se digitar um nome que não existe no mapa, ele entra só no planejamento (útil para área nova ou arrendada).")}` : ""}
        <label style="margin:0 0 0 8px;display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" id="psVer2"${ver2 ? " checked" : ""}> Mostrar 2ª safra${D("Mostra as colunas da 2ª safra (ex.: milho safrinha ou sorgo depois da soja). A 2ª safra usa a mesma área do talhão.")}</label>
      </div>
      <div class="tab-wrap" style="max-height:66vh"><table class="ps" id="psTabTal"><thead>
        <tr><th rowspan="2">Talhão</th>${cens.map(c => `<th class="grp" colspan="${nCol}">${esc(c.nome)}</th>`).join("")}<th rowspan="2"></th></tr>
        <tr>${cens.map(() => `<th class="num">Área (ha)${D("Área plantada neste cenário. Pode ser menor que a do mapa (ex.: tirar carreadores) ou dividida com ⫽.")}</th><th>${ver2 ? "1ª safra" : "Cultura"}</th><th>Variedade${D("Escolha entre as sementes cadastradas no Protocolo da cultura. Define o custo de semente do talhão. Vazio = usa a primeira semente do protocolo.")}</th>${ver2 ? "<th>2ª safra</th><th>Variedade</th>" : ""}`).join("")}</tr></thead>
        <tbody>${lista.map(x => `<tr><td><b>${esc(x.talhao)}</b>${/#[2-9]/.test(x.k) ? ` <small class="mudo">(parte ${x.k.split("#")[1]})</small>` : ""}${Object.values(porCen).some(m => m[x.k]?.avulso) ? ` <small class="mudo">· só no planejamento</small>` : ""}</td>${cens.map(c => celulas(c, x)).join("")}
          <td>${ed ? `<button class="icone" data-div="${esc(x.talhao)}" title="Dividir o talhão em duas culturas">⫽</button><button class="icone" data-del="${x.k}" title="Tirar do planejamento">🗑️</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="${2 + cens.length * nCol}" class="vazio">Nenhum talhão no planejamento.</td></tr>`}</tbody>
        <tfoot><tr><td>Total</td>${cens.map(c => `<td class="num" data-totc="${c.id}"></td><td colspan="${nCol - 1}"></td>`).join("")}<td></td></tr></tfoot></table></div>
      
    </div><div id="psResumoTal"></div></div>`;
  ligarSeletor(corpo);
  resumoTalhoes(cens, f);
  corpo.querySelector("#psVer2").onchange = e => { S.ver2 = e.target.checked; desenharTalhoes(corpo); };
  corpo.querySelector("#psBuscaTal").oninput = e => { S.buscaTal = e.target.value; const pos = e.target.selectionStart; desenharTalhoes(corpo).then(() => { const i = corpo.querySelector("#psBuscaTal"); i.focus(); i.setSelectionRange(pos, pos); }); };
  const ligarUso = i => i.onchange = () => {
    const [cid, id, k] = i.dataset.uso.split("|"); const u = docsCen(cid)[f].usos.find(x => x.id === id); if(!u) return;
    antesDeMudar(cid, f);
    u[k] = k === "areaHa" ? parse(i.value) : (i.value || null);
    if(k === "areaHa") i.value = fIn(u.areaHa);
    if(k === "cultura" || k === "cultura2"){
      const kv = k === "cultura" ? "variedade" : "variedade2";
      if(!sementesDe(cid, f, u[k]).some(x => normTxt(x) === normTxt(u[kv]))) u[kv] = null;
      const td = i.closest("td").nextElementSibling; td.innerHTML = selVariedade(cid, f, u, k, kv, ed); ligarUso(td.querySelector("select"));
    }
    agendarSalvar(cid, f); resumoTalhoes(cens, f);
  };
  corpo.querySelectorAll("[data-uso]").forEach(ligarUso);
  const addTal = corpo.querySelector("#psAddTal");
  if(addTal) addTal.onclick = () => {
    const nome = corpo.querySelector("#psNovoTal").value.trim(); if(!nome) return;
    const t = S.talhoesApp[f].find(x => normTxt(x.nome) === normTxt(nome));
    cens.forEach(c => { antesDeMudar(c.id, f); docsCen(c.id)[f].usos.push({ id: novoId(), talhao: t?.nome || nome, areaHa: num(t?.areaHa), cultura: "Soja", variedade: null, ...(t ? {} : { avulso: true }) }); agendarSalvar(c.id, f); });
    desenharTalhoes(corpo);
  };
  corpo.querySelectorAll("[data-poe]").forEach(b => b.onclick = () => {
    const [cid, tal] = b.dataset.poe.split("|"); const ref = Object.values(porCen).map(m => Object.values(m).find(u => u.talhao === tal)).find(Boolean);
    antesDeMudar(cid, f); docsCen(cid)[f].usos.push({ id: novoId(), talhao: tal, areaHa: num(ref?.areaHa), cultura: "Pasto", variedade: null, ...(ref?.avulso ? { avulso: true } : {}) });
    agendarSalvar(cid, f); desenharTalhoes(corpo);
  });
  corpo.querySelectorAll("[data-div]").forEach(b => b.onclick = () => {
    const tal = b.dataset.div;
    cens.forEach(c => { antesDeMudar(c.id, f); const ref = docsCen(c.id)[f].usos.find(u => u.talhao === tal); docsCen(c.id)[f].usos.push({ id: novoId(), talhao: tal, areaHa: 0, cultura: "Pasto", variedade: null, ...(ref?.avulso ? { avulso: true } : {}) }); agendarSalvar(c.id, f); });
    desenharTalhoes(corpo);
  });
  corpo.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    const k = b.dataset.del, tal = chaves.find(x => x.k === k)?.talhao;
    if(!confirm(`Tirar o talhão ${tal}${/#[2-9]/.test(k) ? " (parte " + k.split("#")[1] + ")" : ""} do planejamento, em todos os cenários? Dá para voltar com “Desfazer”.`)) return;
    cens.forEach(c => { const u = porCen[c.id][k]; if(!u) return; antesDeMudar(c.id, f); docsCen(c.id)[f].usos = docsCen(c.id)[f].usos.filter(x => x !== u); agendarSalvar(c.id, f); });
    desenharTalhoes(corpo);
  });
}
function resumoTalhoes(cens, f){
  const box = EL.querySelector("#psResumoTal"); if(!box) return;
  box.innerHTML = cens.map(c => {
    const usos = docsCen(c.id)[f].usos || [], tot = usos.reduce((s, u) => s + num(u.areaHa), 0);
    const por = {}, por2 = {};
    usos.forEach(u => { por[u.cultura] = (por[u.cultura] || 0) + num(u.areaHa); if(u.cultura2) por2[u.cultura2] = (por2[u.cultura2] || 0) + num(u.areaHa); });
    const td = EL.querySelector(`[data-totc="${c.id}"]`); if(td) td.textContent = fN(tot);
    return `<div class="painel" style="padding:12px 14px"><h3 style="font-size:14px;margin-bottom:8px">${esc(c.nome)}</h3><table class="ps"><tbody>${CULTURAS.filter(k => por[k]).map(k => `<tr><td>${k}</td><td class="num">${fN(por[k])} ha</td><td class="num">${fPct(tot ? por[k] / tot : 0)}</td></tr>`).join("")}
      <tr class="sub"><td>Total</td><td class="num">${fN(tot)} ha</td><td class="num">100%</td></tr>
      ${Object.keys(por2).length ? `<tr><td colspan="3" class="mudo" style="padding-top:8px">2ª safra</td></tr>` + CULTURAS.filter(k => por2[k]).map(k => `<tr><td>${k}</td><td class="num">${fN(por2[k])} ha</td><td class="num">${fPct(tot ? por2[k] / tot : 0)}</td></tr>`).join("") : ""}</tbody></table></div>`;
  }).join("");
}

// ============================ PROTOCOLO ============================
const DICA_PROTO = {
  posicionamento: "Momento da aplicação: DES1 = 1ª dessecação, PRÉ = pré-emergente, POS1 = 1ª pós-emergência, FUN1 = 1ª de fungicida, PL = plantio, TS = tratamento de sementes.\nNas sementes, V1, V2… só numeram as variedades.",
  funcao: "Para que serve o produto (ex.: folha larga, percevejo, ferrugem). Livre, só para consulta.",
  produto: "Comece a digitar para escolher do cadastro de produtos. Um nome novo também é aceito.",
  unidade: "Unidade da dose e do preço: L, kg, t, bag… O preço tem que estar na mesma unidade.",
  dose: "Quantidade por hectare em cada aplicação.\nSementes: embalagens por ha (ex.: 240 mil sementes ÷ 5 milhões por bag = 0,048).\nCorretivos: t/ha.",
  aplicacoes: "Quantas vezes o produto entra. Aceita fração:\n**0,5** = metade da área (ex.: braquiária em parte do milho)\n**0,33** = calcário que vale por 3 safras\n**0** = fica como opção, sem custo.",
  preco: "Preço por unidade (R$/L, R$/kg, R$/t…). Também pode ser lançado na aba 💲 Preços, que atualiza todas as fazendas de uma vez.",
  rha: "Custo por hectare = dose × nº de aplicações × preço.",
  sc: "Custo por hectare convertido em sacas, com o preço da cultura (aba Parâmetros).",
  pct: "Participação da linha no custo total de insumos da cultura.",
  total: "R$/ha × área da cultura na fazenda. Sementes: área de cada variedade × dose × preço."
};
const COLS_PROTO = [["posicionamento", "Posicion."], ["funcao", "Função"], ["produto", "Produto"], ["unidade", "Un."], ["dose", "Dose/ha", 1], ["aplicacoes", "Nº aplic.", 1], ["preco", "Preço unit. (R$)", 1], ["rha", "R$/ha", 1], ["sc", "sc/ha", 1], ["pct", "% do total", 1], ["total", "Total (R$)", 1]];
function desenharProtocolo(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = seletorFazendas() + "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return ligarSeletor(corpo); }
  const f = S.fid, d = dadoAtual(), ed = podeEditar(f), P = protoAtual();
  const outros = S.cenarios.filter(c => c.id !== S.cenId);
  corpo.innerHTML = seletorFazendas() + CU("Como usar o Protocolo de insumos", [
      "Escolha a fazenda e a cultura (🌱 Soja, 🌽 Milho safrinha, 🌾 Sorgo, 🌾 Milheto). Cada uma tem o próprio protocolo.",
      "Use <b>＋ linha</b> no título da categoria para incluir um produto nela. Clique no título de uma coluna para ordenar.",
      "<b>Custo da linha</b> = dose × nº de aplicações × preço. O nº de aplicações aceita fração (0,5 = metade da área; 0 = opção sem custo).",
      "<b>Sementes</b> são as variedades da cultura: cada talhão paga só a variedade escolhida em Talhões e uso (vazio = a primeira da lista). Dose em embalagem/ha.",
      "<b>Consórcio e cobertura</b>: braquiária com o milho, crotalária, milheto de cobertura. Dose em kg/ha; se for só parte da área, use a fração no nº de aplicações.",
      "<b>Corretivos</b> (calcário, gesso): dose em t/ha; se a correção vale por várias safras, use a fração (0,33 = 3 safras).",
      "<b>Posicionamento</b>: DES1 = 1ª dessecação, PRÉ = pré-emergente, POS1 = 1ª pós, FUN1 = 1º fungicida, PL = plantio, TS = tratamento de sementes; nas sementes, V1, V2… numeram as variedades."]) + `
    <div class="ps-faz">${PRINCIPAIS.map(c => `<button data-cp="${esc(c)}" class="${c === S.cultP ? "on" : ""}" style="border-radius:8px">${{ "Soja": "🌱", "Milho safrinha": "🌽", "Sorgo": "🌾", "Milheto": "🌾" }[c] || "🌱"} ${esc(c)}</button>`).join("")}</div>
    <div class="ps-acoes">
      <select id="psFiltroCat"><option value="">Todas as categorias</option>${CATEGORIAS.map(c => `<option${c === S.filtroCat ? " selected" : ""}>${c}</option>`).join("")}</select>
      <input id="psBusca" placeholder="Buscar produto ou posicionamento…" value="${esc(S.busca)}" style="width:240px">
      ${ed ? `<select id="psAddLinha"><option value="">+ Linha em…</option>${CATEGORIAS.map(c => `<option>${c}</option>`).join("")}</select>
      ${D("**+ Linha em…** inclui um produto na categoria escolhida. Também dá para usar o ＋ linha no título de cada categoria.\n**Copiar de outra fazenda** traz o protocolo inteiro dela para esta cultura.\n**Copiar para outro cenário** leva este protocolo para o cenário escolhido.")}<select id="psCopiarDe"><option value="">Copiar protocolo de outra fazenda…</option>${fids.filter(x => x !== f).map(x => `<option value="${x}">${esc(nomeFaz(x))}</option>`).join("")}</select>
      ${outros.length ? `<select id="psCopiarPara"><option value="">Copiar para outro cenário…</option>${outros.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join("")}</select>` : ""}` : ""}
      <span class="mudo" id="psAreaSoja"></span>
    </div>
    <div class="tab-wrap" style="max-height:68vh"><table class="ps" id="psTabProto"><thead><tr><th>Categoria</th>${COLS_PROTO.map(([k, t, n]) => `<th class="${n ? "num" : ""}" data-ord="${k}">${t}${S.ordem?.k === k ? (S.ordem.asc ? " ▲" : " ▼") : ""}${D(DICA_PROTO[k] || "")}</th>`).join("")}<th></th></tr></thead><tbody></tbody><tfoot></tfoot></table></div>
    <datalist id="psListaProd">${S.catalogo.map(p => `<option value="${esc(p.nome)}">${esc(p.ingredienteAtivo || "")}</option>`).join("")}</datalist>
    <datalist id="psListaPos">${POSICIONAMENTOS.map(p => `<option value="${esc(p)}">`).join("")}</datalist>
    `;
  ligarSeletor(corpo);
  corpo.querySelectorAll("[data-cp]").forEach(b => b.onclick = () => { S.cultP = b.dataset.cp; S.ordem = null; desenharProtocolo(corpo); });
  corpo.querySelector("#psFiltroCat").onchange = e => { S.filtroCat = e.target.value; linhasProtocolo(corpo); };
  corpo.querySelector("#psBusca").oninput = e => { S.busca = e.target.value; linhasProtocolo(corpo); };
  corpo.querySelectorAll("[data-ord]").forEach(th => th.onclick = () => { const k = th.dataset.ord; S.ordem = S.ordem?.k === k ? (S.ordem.asc ? { k, asc: false } : null) : { k, asc: true }; desenharProtocolo(corpo); });
  if(ed){
    corpo.querySelector("#psAddLinha").onchange = e => { const c = e.target.value; e.target.value = ""; if(c) novaLinha(corpo, c); };
    corpo.querySelector("#psCopiarDe").onchange = e => {
      const de = e.target.value; e.target.value = ""; if(!de) return;
      if(!confirm(`Substituir o protocolo de ${S.cultP.toLowerCase()} de ${curtoFaz(f)} (${cenAtual().nome}) pelo de ${curtoFaz(de)}? Dá para voltar com “Desfazer”.`)) return;
      antesDeMudar(S.cenId, f); P.protocolo = JSON.parse(JSON.stringify(docsCen()[de].principais[S.cultP]?.protocolo || [])).map(l => ({ ...l, id: novoId() })); agendarSalvar(S.cenId, f); linhasProtocolo(corpo);
    };
    const para = corpo.querySelector("#psCopiarPara");
    if(para) para.onchange = e => {
      const cid = e.target.value; e.target.value = ""; if(!cid) return; const cn = S.cenarios.find(c => c.id === cid);
      if(!confirm(`Copiar este protocolo de ${S.cultP.toLowerCase()} para ${curtoFaz(f)} no ${cn.nome}? O protocolo de lá será substituído.`)) return;
      antesDeMudar(cid, f);
      if(!docsCen(cid)[f]) (S.docs[cid] ||= {})[f] = migrar(JSON.parse(JSON.stringify(d)));
      (docsCen(cid)[f].principais[S.cultP] ||= principalVazia()).protocolo = JSON.parse(JSON.stringify(P.protocolo)).map(l => ({ ...l, id: novoId() })); agendarSalvar(cid, f);
      marcarSalvo(`Protocolo copiado para o ${cn.nome}.`);
    };
  }
  linhasProtocolo(corpo);
}
function novaLinha(corpo, categoria){
  const f = S.fid, P = protoAtual(); antesDeMudar(S.cenId, f);
  const un = { Fertilizantes: "t", Corretivos: "t", Sementes: "bag", "Consórcio e cobertura": "kg" }[categoria] || "L";
  const l = { id: novoId(), categoria, posicionamento: "", funcao: "", produto: "", unidade: un, dose: 0, aplicacoes: 1, preco: 0 };
  // entra logo depois da última linha da mesma categoria
  const ult = P.protocolo.map(x => x.categoria).lastIndexOf(categoria);
  P.protocolo.splice(ult >= 0 ? ult + 1 : P.protocolo.length, 0, l);
  agendarSalvar(S.cenId, f); S.busca = ""; const b = corpo.querySelector("#psBusca"); if(b) b.value = "";
  linhasProtocolo(corpo, l.id);
}
const protoAtual = () => { const d = dadoAtual(); return d.principais[S.cultP] ||= principalVazia(); };
const calcAtual = () => calcularFazenda(dadoAtual()).principais[S.cultP];
function linhasProtocolo(corpo, focarUltima){
  const f = S.fid, d = protoAtual(), ed = podeEditar(f), dis = ed ? "" : " disabled";
  const x = calcAtual(), r = { linhas: x.linhas, porCat: x.porCat, semSemente: x.semSemente, soja: x };
  const porId = Object.fromEntries(r.linhas.map(l => [l.id, l]));
  corpo.querySelector("#psAreaSoja").innerHTML = `Área de ${esc(S.cultP.toLowerCase())}: <b>${fN(x.area)} ha</b> · preço ${fR(x.preco)}/sc${!x.area ? " · <span class='tag pend'>nenhum talhão com esta cultura neste cenário</span>" : ""}`;
  const q = normTxt(S.busca);
  const visiveis = (d.protocolo || []).filter(l => (!S.filtroCat || l.categoria === S.filtroCat) && (!q || normTxt(l.produto + l.posicionamento + l.funcao).includes(q)));
  const ordenar = arr => !S.ordem ? arr : arr.slice().sort((a, b) => { const va = porId[a.id]?.[S.ordem.k] ?? a[S.ordem.k], vb = porId[b.id]?.[S.ordem.k] ?? b[S.ordem.k];
    const x = typeof va === "number" || typeof vb === "number" ? num(va) - num(vb) : String(va || "").localeCompare(String(vb || ""), "pt-BR", { numeric: true }); return S.ordem.asc ? x : -x; });
  const cel = (l, k, w, n) => `<input class="cel${n ? " n" : ""}" ${w ? `style="width:${w}px"` : ""} data-pl="${l.id}|${k}" value="${n ? fIn(l[k]) : esc(l[k] ?? "")}"${k === "produto" ? ' list="psListaProd"' : k === "posicionamento" ? ' list="psListaPos"' : ""}${dis}>`;
  const linha = l => { const c = porId[l.id] || {}; const sem = l.categoria === "Sementes";
    return `<tr data-row="${l.id}"><td><select class="cel" data-pl="${l.id}|categoria"${dis}>${CATEGORIAS.map(k => `<option${k === l.categoria ? " selected" : ""}>${k}</option>`).join("")}</select></td>
      <td>${cel(l, "posicionamento", 84)}</td><td>${cel(l, "funcao", 100)}</td><td>${cel(l, "produto", 165)}</td>
      <td><select class="cel un" data-pl="${l.id}|unidade"${dis}>${[...new Set(UNIDADES.concat(l.unidade ? [l.unidade] : []))].map(u => `<option${u === l.unidade ? " selected" : ""}>${u}</option>`).join("")}</select></td>
      <td class="num">${cel(l, "dose", 0, 1)}</td><td class="num">${sem ? `<span class="mudo" title="Sementes: área de cada talhão × dose">${fN(c.area, 2, 0)} ha</span>` : cel(l, "aplicacoes", 0, 1)}</td><td class="num">${cel(l, "preco", 0, 1)}</td>
      <td class="num" data-c="rha">${fR(c.rha)}</td><td class="num" data-c="sc">${fN(c.sc, 2)}</td><td class="num" data-c="pct">${fPct(c.pct)}</td><td class="num" data-c="total">${fR(c.total)}</td>
      <td>${ed ? `<button class="icone" data-dl="${l.id}" title="Excluir linha">🗑️</button>` : ""}</td></tr>`; };
  const todas = ed && !q && !S.filtroCat; // sem filtro, mostra também as categorias vazias para dar para incluir linha nelas
  const cats = CATEGORIAS.filter(c => (todas && c === S.filtroCat) || visiveis.some(l => l.categoria === c) || (todas && ["Fertilizantes", "Corretivos", "Sementes", "Herbicidas", "Inseticidas", "Fungicidas"].includes(c)) || (S.filtroCat === c))
    .concat([...new Set(visiveis.map(l => l.categoria))].filter(c => !CATEGORIAS.includes(c)));
  corpo.querySelector("#psTabProto tbody").innerHTML = cats.map(c => {
    const pc = r.porCat[c] || { rha: 0, sc: 0, pct: 0, total: 0 };
    return `<tr class="cat"><td colspan="${COLS_PROTO.length + 2}">${esc(c)}${ed ? ` <button class="icone" data-addcat="${esc(c)}" title="Incluir linha em ${esc(c)}" style="opacity:.9;font-size:13px;font-weight:600;color:var(--rain)">＋ linha</button>` : ""}</td></tr>` + ordenar(visiveis.filter(l => l.categoria === c)).map(linha).join("") +
      `<tr class="sub" data-subcat="${esc(c)}"><td colspan="8">Subtotal ${esc(c)}</td><td class="num">${fR(pc.rha)}</td><td class="num">${fN(pc.sc, 2)}</td><td class="num">${fPct(pc.pct)}</td><td class="num">${fR(pc.total)}</td><td></td></tr>`;
  }).join("") || `<tr><td colspan="${COLS_PROTO.length + 2}" class="vazio">Nenhuma linha${S.filtroCat || S.busca ? " com esse filtro" : " no protocolo"}.</td></tr>`;
  corpo.querySelector("#psTabProto tfoot").innerHTML = `<tr><td colspan="8">Total de insumos${r.semSemente ? ` <small>(⚠ ${fN(r.semSemente)} ha sem semente no protocolo)</small>` : ""}</td><td class="num">${fR(r.soja.insumosHa)}</td><td class="num">${fN(r.soja.insumosSc, 2)}</td><td class="num">100%</td><td class="num">${fR(r.soja.insumos)}</td><td></td></tr>`;
  ligarLinhas(corpo);
  corpo.querySelectorAll("[data-addcat]").forEach(b => b.onclick = () => novaLinha(corpo, b.dataset.addcat));
  if(focarUltima){ const tr = corpo.querySelector(`tr[data-row="${focarUltima}"]`); tr?.scrollIntoView({ block: "center" }); tr?.querySelector("[data-pl$='|produto']")?.focus(); }
}
function ligarLinhas(corpo){
  const f = S.fid, d = protoAtual();
  corpo.querySelectorAll("[data-pl]").forEach(i => i.onchange = () => {
    const [id, k] = i.dataset.pl.split("|"); const l = d.protocolo.find(x => x.id === id); if(!l) return;
    antesDeMudar(S.cenId, f);
    if(["dose", "aplicacoes", "preco"].includes(k)){ l[k] = parse(i.value); i.value = fIn(l[k]); }
    else l[k] = i.value.trim();
    if(k === "produto"){
      const p = S.catalogo.find(x => normTxt(x.nome) === normTxt(l.produto));
      l.produtoId = p?.id || null;
      if(p?.unidade && UNIDADES.includes(p.unidade)) l.unidade = p.unidade;
      if(p?.categoria && CATEGORIAS.includes(p.categoria) && !l.posicionamento && !num(l.preco)) l.categoria = p.categoria;
    }
    agendarSalvar(S.cenId, f);
    if(k === "categoria" || k === "produto" && l.categoria === "Sementes") return linhasProtocolo(corpo);
    if(k === "produto"){ const u = i.closest("tr").querySelector("[data-pl$='|unidade']"); if(u) u.value = l.unidade; }
    atualizarNumeros(corpo);
  });
  corpo.querySelectorAll("[data-dl]").forEach(b => b.onclick = () => {
    const l = d.protocolo.find(x => x.id === b.dataset.dl); if(!l) return;
    if(!confirm(`Excluir ${l.produto || "esta linha"} do protocolo? Dá para voltar com “Desfazer”.`)) return;
    antesDeMudar(S.cenId, f); d.protocolo = d.protocolo.filter(x => x !== l); agendarSalvar(S.cenId, f); linhasProtocolo(corpo);
  });
}
// recalcula só os números (sem redesenhar a tabela, para não perder o foco ao digitar)
function atualizarNumeros(corpo){
  const x = calcAtual(), r = { linhas: x.linhas, porCat: x.porCat, soja: x };
  r.linhas.forEach(l => { const tr = corpo.querySelector(`tr[data-row="${l.id}"]`); if(!tr) return;
    tr.querySelector("[data-c=rha]").textContent = fR(l.rha); tr.querySelector("[data-c=sc]").textContent = fN(l.sc, 2);
    tr.querySelector("[data-c=pct]").textContent = fPct(l.pct); tr.querySelector("[data-c=total]").textContent = fR(l.total); });
  corpo.querySelectorAll("[data-subcat]").forEach(tr => { const pc = r.porCat[tr.dataset.subcat] || {}; const td = tr.querySelectorAll("td");
    td[1].textContent = fR(pc.rha); td[2].textContent = fN(pc.sc, 2); td[3].textContent = fPct(pc.pct); td[4].textContent = fR(pc.total); });
  const ft = corpo.querySelectorAll("#psTabProto tfoot td");
  if(ft.length > 4){ ft[1].textContent = fR(r.soja.insumosHa); ft[2].textContent = fN(r.soja.insumosSc, 2); ft[4].textContent = fR(r.soja.insumos); }
}

// ============================ PREÇOS ============================
// um produto aparece em várias fazendas e culturas: o preço é lançado uma vez e vale para todas as linhas
function produtosDoCenario(cid, fids){
  const m = {};
  (fids || fidsCen(cid)).forEach(f => {
    const d = docsCen(cid)[f], r = calcularFazenda(d);
    PRINCIPAIS.forEach(c => (d.principais[c]?.protocolo || []).forEach(l => {
      if(!l.produto) return;
      const k = normTxt(l.produto) + "|" + (l.unidade || "");
      const x = m[k] ||= { k, produto: l.produto, unidade: l.unidade || "", categoria: l.categoria, linhas: [], precos: new Set(), usos: new Set(), volume: 0, valor: 0, porFaz: {} };
      const calc = r.principais[c].linhas.find(z => z.id === l.id) || {};
      x.linhas.push({ f, c, l }); x.precos.add(num(l.preco)); x.usos.add(`${curtoFaz(f)} · ${c}`);
      x.volume += num(calc.volume); x.valor += num(calc.total);
      const pf = x.porFaz[f] ||= { volume: 0, valor: 0 }; pf.volume += num(calc.volume); pf.valor += num(calc.total);
    }));
  });
  return Object.values(m).sort((a, b) => CATEGORIAS.indexOf(a.categoria) - CATEGORIAS.indexOf(b.categoria) || a.produto.localeCompare(b.produto, "pt-BR"));
}
function filtrosLista(idCat, idBusca, valCat, valBusca, extra){
  return `<div class="ps-acoes"><select id="${idCat}"><option value="">Todas as categorias</option>${CATEGORIAS.map(c => `<option${c === valCat ? " selected" : ""}>${c}</option>`).join("")}</select>
    <input id="${idBusca}" placeholder="Buscar produto…" value="${esc(valBusca)}" style="width:220px">${extra || ""}</div>`;
}
function desenharPrecos(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return; }
  const outros = S.cenarios.filter(c => c.id !== S.cenId);
  corpo.innerHTML = CU("Como usar os Preços", [
      "Lista cada produto usado no cenário uma vez só. Lance o preço aqui em vez de linha por linha no protocolo.",
      "O preço vale para todas as fazendas e culturas do cenário que você pode editar. Marque a opção ao lado para valer também nos outros cenários da safra.",
      "Produto que aparece duas vezes com unidades diferentes (ex.: kg e L) está lançado de jeitos diferentes no protocolo: confira e padronize.",
      "Produtos com quantidade e sem preço ficam destacados, porque ainda não entram no custo."]) + filtrosLista("psCatPr", "psBuscaPr", S.catPr, S.buscaPr,
    outros.length ? `<label style="margin:0 0 0 8px;display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" id="psTodosCen"${S.todosCen ? " checked" : ""}> Aplicar também nos outros cenários da safra</label>` : "") +
    `<div class="tab-wrap" style="max-height:70vh"><table class="ps" id="psTabPr"><thead><tr><th>Categoria</th><th>Produto</th><th>Un.</th><th class="num">Preço unitário (R$)${D("Digite o preço e saia do campo: todas as linhas do protocolo com este produto e unidade passam a usar esse preço.\n**vários** = fazendas com preços diferentes.")}</th><th>Usado em</th><th class="num">Quantidade no cenário${D("Soma de área × dose × nº de aplicações em todas as fazendas e culturas do cenário.")}</th><th class="num">Valor no cenário</th></tr></thead><tbody></tbody><tfoot></tfoot></table></div>
    `;
  corpo.querySelector("#psCatPr").onchange = e => { S.catPr = e.target.value; linhasPrecos(corpo); };
  corpo.querySelector("#psBuscaPr").oninput = e => { S.buscaPr = e.target.value; linhasPrecos(corpo); };
  const tc = corpo.querySelector("#psTodosCen"); if(tc) tc.onchange = e => { S.todosCen = e.target.checked; };
  linhasPrecos(corpo);
}
function linhasPrecos(corpo){
  const q = normTxt(S.buscaPr);
  const itens = produtosDoCenario(S.cenId).filter(x => (!S.catPr || x.categoria === S.catPr) && (!q || normTxt(x.produto).includes(q)));
  const semPreco = itens.filter(x => [...x.precos].every(p => !p) && x.volume).length;
  corpo.querySelector("#psTabPr tbody").innerHTML = itens.map(x => {
    const ps = [...x.precos], unico = ps.length === 1;
    return `<tr><td>${esc(x.categoria)}</td><td><b>${esc(x.produto)}</b></td><td>${esc(x.unidade)}</td>
      <td class="num"><input class="cel n" style="width:110px${!unico ? ";border-color:#F59E0B" : ""}" data-pr="${esc(x.k)}" value="${unico ? fIn(ps[0]) : ""}" placeholder="${unico ? "" : "vários (" + fN(Math.min(...ps), 2, 0) + "–" + fN(Math.max(...ps), 2, 0) + ")"}"></td>
      <td class="mudo" style="white-space:normal;max-width:320px">${[...x.usos].map(esc).join(", ")}</td>
      <td class="num">${fN(x.volume, 2, 0)} ${esc(x.unidade)}</td><td class="num">${fR(x.valor)}</td></tr>`;
  }).join("") || "<tr><td colspan='7' class='vazio'>Nenhum produto.</td></tr>";
  corpo.querySelector("#psTabPr tfoot").innerHTML = `<tr><td colspan="6">${itens.length} produto(s)${semPreco ? ` · ⚠ ${semPreco} com quantidade e sem preço` : ""}</td><td class="num">${fR(itens.reduce((s, x) => s + x.valor, 0))}</td></tr>`;
  corpo.querySelectorAll("[data-pr]").forEach(i => i.onchange = () => {
    if(!i.value.trim()) return;
    const v = parse(i.value), [prodN, un] = i.dataset.pr.split("|");
    const cens = S.todosCen ? S.cenarios.map(c => c.id) : [S.cenId];
    let n = 0;
    cens.forEach(cid => fidsCen(cid).filter(podeEditar).forEach(f => {
      const d = docsCen(cid)[f]; let mudou = false;
      PRINCIPAIS.forEach(c => (d.principais[c]?.protocolo || []).forEach(l => {
        if(normTxt(l.produto) === prodN && (l.unidade || "") === un && num(l.preco) !== v){ if(!mudou){ antesDeMudar(cid, f); mudou = true; } l.preco = v; n++; }
      }));
      if(mudou) agendarSalvar(cid, f);
    }));
    marcarSalvo(n ? `Preço atualizado em ${n} linha(s)…` : "Nada a mudar.");
    linhasPrecos(corpo);
  });
}

// ============================ NECESSIDADE DE INSUMOS ============================
// quantidade = área × dose × aplicações (semente: área de cada variedade × dose) + perdas, arredondada para a embalagem
const embalagens = () => S.safras.find(x => x.id === S.safraId)?.embalagens || {};
async function salvarEmbalagem(k, v){
  const sf = S.safras.find(x => x.id === S.safraId); if(!sf) return;
  sf.embalagens = { ...(sf.embalagens || {}), [k]: v };
  try{ await setDoc(refSafra(S.safraId), { embalagens: { [k]: v } }, { merge: true }); marcarSalvo("Tudo salvo ✓"); }catch(e){ C.alertaErro(e); }
}
function itensNecessidade(){
  const fids = S.filtroFaz === "todas" ? fidsCen() : [S.filtroFaz].filter(f => docsCen()[f]);
  const emb = embalagens();
  return produtosDoCenario(S.cenId, fids).filter(x => x.volume > 0).map(x => {
    // perdas: a da fazenda (média ponderada pelo volume, quando são várias)
    const perdas = Object.entries(x.porFaz).reduce((s, [f, v]) => s + v.volume * num(docsCen()[f].params?.perdasPct ?? 3), 0) / (x.volume || 1);
    const comPerdas = x.volume * (1 + perdas / 100);
    const e = num(emb[x.k]);
    const nEmb = e ? Math.ceil(comPerdas / e - 1e-9) : null;
    const comprar = e ? nEmb * e : comPerdas;
    const precos = [...x.precos].filter(Boolean), preco = x.valor && x.volume ? x.valor / x.volume : (precos[0] || 0);
    return { ...x, perdas, comPerdas, emb: e, nEmb, comprar, preco, valorCompra: comprar * preco };
  });
}
function desenharNecessidade(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return; }
  if(S.filtroFaz !== "todas" && !fids.includes(S.filtroFaz)) S.filtroFaz = "todas";
  corpo.innerHTML = CU("Como usar a Necessidade de insumos", [
      "Mostra quanto de cada produto o planejamento precisa, por fazenda ou somando todas.",
      "Lance o tamanho da embalagem para arredondar a compra (ex.: 20 para galão de 20 L, 1000 para big bag de 1 t).",
      "<b>⬇️ Excel</b> gera a planilha para o setor de compras: uma aba consolidada e uma por fazenda.",
      "Estoque e compras continuam no Datasul: esta lista é só a necessidade do planejamento."]) + filtrosLista("psCatNe", "psBuscaNe", S.catPr, S.buscaPr,
    `<select id="psFazNe"><option value="todas">Todas as fazendas (consolidado)</option>${fids.map(f => `<option value="${f}"${f === S.filtroFaz ? " selected" : ""}>${esc(nomeFaz(f))}</option>`).join("")}</select>
     <button class="btn sec" id="psExpNe">⬇️ Excel</button>`) +
    `<div class="tab-wrap" style="max-height:70vh"><table class="ps" id="psTabNe"><thead><tr><th>Categoria</th><th>Produto</th><th>Un.</th><th class="num">Necessidade${D("Área × dose × nº de aplicações (sementes: área de cada variedade × dose).")}</th><th class="num">Perdas${D("Margem de perdas da fazenda (aba Parâmetros). No consolidado é a média ponderada.")}</th><th class="num">Com perdas</th><th class="num">Embalagem${D("Tamanho da embalagem na mesma unidade (ex.: 20 para galão de 20 L). Vale para a safra toda. Vazio = sem arredondar.")}</th><th class="num">Nº embalagens</th><th class="num">Quantidade a comprar${D("Nº de embalagens × tamanho da embalagem, arredondado para cima.")}</th><th class="num">Preço unit.</th><th class="num">Valor</th></tr></thead><tbody></tbody><tfoot></tfoot></table></div>
    `;
  corpo.querySelector("#psCatNe").onchange = e => { S.catPr = e.target.value; linhasNecessidade(corpo); };
  corpo.querySelector("#psBuscaNe").oninput = e => { S.buscaPr = e.target.value; linhasNecessidade(corpo); };
  corpo.querySelector("#psFazNe").onchange = e => { S.filtroFaz = e.target.value; linhasNecessidade(corpo); };
  corpo.querySelector("#psExpNe").onclick = exportarNecessidade;
  linhasNecessidade(corpo);
}
function linhasNecessidade(corpo){
  const q = normTxt(S.buscaPr);
  const itens = itensNecessidade().filter(x => (!S.catPr || x.categoria === S.catPr) && (!q || normTxt(x.produto).includes(q)));
  const cats = CATEGORIAS.filter(c => itens.some(x => x.categoria === c));
  const linha = x => `<tr><td>${esc(x.categoria)}</td><td><b>${esc(x.produto)}</b></td><td>${esc(x.unidade)}</td>
    <td class="num">${fN(x.volume, 2, 0)}</td><td class="num">${fN(x.perdas, 1, 0)}%</td><td class="num">${fN(x.comPerdas, 2, 0)}</td>
    <td class="num"><input class="cel n" style="width:80px" data-emb="${esc(x.k)}" value="${x.emb ? fIn(x.emb) : ""}" placeholder="—"></td>
    <td class="num">${x.nEmb != null ? fN(x.nEmb, 0) : ""}</td><td class="num"><b>${fN(x.comprar, 2, 0)} ${esc(x.unidade)}</b></td>
    <td class="num">${x.preco ? fR(x.preco) : "<span class='tag pend'>sem preço</span>"}</td><td class="num">${fR(x.valorCompra)}</td></tr>`;
  corpo.querySelector("#psTabNe tbody").innerHTML = cats.map(c => {
    const xs = itens.filter(x => x.categoria === c);
    return `<tr class="cat"><td colspan="11">${esc(c)}</td></tr>` + xs.map(linha).join("") +
      `<tr class="sub"><td colspan="10">Subtotal ${esc(c)}</td><td class="num">${fR(xs.reduce((s, x) => s + x.valorCompra, 0))}</td></tr>`;
  }).join("") || "<tr><td colspan='11' class='vazio'>Nenhum insumo com quantidade neste cenário.</td></tr>";
  corpo.querySelector("#psTabNe tfoot").innerHTML = `<tr><td colspan="10">Total (${itens.length} produtos)</td><td class="num">${fR(itens.reduce((s, x) => s + x.valorCompra, 0))}</td></tr>`;
  corpo.querySelectorAll("[data-emb]").forEach(i => i.onchange = async () => { await salvarEmbalagem(i.dataset.emb, parse(i.value) || null); linhasNecessidade(corpo); });
}
function exportarNecessidade(){
  if(typeof XLSX === "undefined") return alert("A biblioteca do Excel não carregou. Recarregue a página.");
  const fids = S.filtroFaz === "todas" ? fidsCen() : [S.filtroFaz];
  const r2 = v => Math.round(v * 100) / 100;
  const wb = XLSX.utils.book_new();
  const folha = (nome, itens) => {
    const aoa = [["Categoria", "Produto", "Unidade", "Necessidade", "Perdas (%)", "Com Perdas", "Embalagem", "Nº de Embalagens", "Quantidade a Comprar", "Preço Unitário (R$)", "Valor (R$)"]]
      .concat(itens.map(x => [x.categoria, x.produto, x.unidade, r2(x.volume), r2(x.perdas), r2(x.comPerdas), x.emb || "", x.nEmb ?? "", r2(x.comprar), r2(x.preco), r2(x.valorCompra)]));
    aoa.push(["Total", "", "", "", "", "", "", "", "", "", r2(itens.reduce((s, x) => s + x.valorCompra, 0))]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = aoa[0].map((h, i) => ({ wch: Math.min(40, Math.max(String(h).length, ...aoa.slice(1).map(l => String(l[i] ?? "").length)) + 2) }));
    XLSX.utils.book_append_sheet(wb, ws, nome.slice(0, 31));
  };
  const atual = S.filtroFaz;
  folha(atual === "todas" ? "Consolidado" : curtoFaz(atual), itensNecessidade());
  if(atual === "todas" && fids.length > 1) fids.forEach(f => { S.filtroFaz = f; folha(curtoFaz(f), itensNecessidade()); });
  S.filtroFaz = atual;
  const sf = S.safras.find(x => x.id === S.safraId);
  XLSX.writeFile(wb, `Necessidade de Insumos ${(sf?.nome || "").replace("/", "-")} ${cenAtual().nome}.xlsx`);
}
