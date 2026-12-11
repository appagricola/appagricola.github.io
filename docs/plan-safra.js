// Planejamento de Safra (escritório, tela larga). Carregado só quando o módulo é aberto.
// Dados: planSafras/{safra} · planSafras/{safra}/cenarios/{cenário} · .../cenarios/{cenário}/fazendas/{fazenda}
import { collection, getDocs, doc, getDoc, setDoc, deleteDoc, writeBatch, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { CULTURAS, CATEGORIAS, DEFENSIVOS, POSICIONAMENTOS, UNIDADES, calcularFazenda, consolidar, normTxt } from "./plan-safra-calc.js";

let C = null;          // contexto do escritório (db, fazendas, permissões)
let EL = null;         // contêiner da tela
const S = { safras: [], safraId: null, cenarios: [], cenId: null, docs: {}, aba: "painel", fid: null, catalogo: [], talhoesApp: {}, undo: [], filtroCat: "", busca: "", buscaTal: "", metrica: "resultado", ordem: null };
let grafPainel = null;

// ---------- formatação ----------
const esc = t => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const fN = (v, d = 2, min = d) => num(v).toLocaleString("pt-BR", { minimumFractionDigits: min, maximumFractionDigits: d });
const fR = v => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fR0 = v => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const fPct = v => (num(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
const fIn = v => v == null || v === "" ? "" : num(v).toLocaleString("pt-BR", { maximumFractionDigits: 4 }); // valor dentro de célula editável
const parse = s => { s = String(s ?? "").trim().replace(/\s|R\$|%/g, ""); if(!s) return 0; if(s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); const x = Number(s); return Number.isFinite(x) ? x : 0; };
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
  if(d){ (S.docs[u.cenId] ||= {})[u.fid] = d; agendarSalvar(u.cenId, u.fid); }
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
    try{ const d = await getDoc(refFaz(S.safraId, c.id, f)); if(d.exists()){ const v = d.data(); delete v.atualizadoEm; (S.docs[c.id] ||= {})[f] = v; } }catch(e){}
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
      <button class="btn sec" id="psNovaSafra">+ Safra</button>
      <div class="campo"><label>Cenário</label><select id="psCen">${S.cenarios.map(c => `<option value="${c.id}"${c.id === S.cenId ? " selected" : ""}>${esc(c.nome)}</option>`).join("") || "<option value=''>—</option>"}</select></div>
      <button class="btn sec" id="psNovoCen"${S.safraId ? "" : " disabled"}>+ Cenário</button>
      <button class="btn sec" id="psDupCen"${cen ? "" : " disabled"}>⧉ Duplicar cenário</button>
      <button class="btn sec" id="psEdCen"${cen ? "" : " disabled"}>✏️ Editar</button>
      ${C.isAdmin && cen ? `<button class="btn sec" id="psExcCen" style="color:#B91C1C">🗑️ Excluir cenário</button>` : ""}
      <button class="btn sec" id="psDesfazer"${S.undo.length ? "" : " disabled"} title="Desfaz a última alteração">↶ Desfazer</button>
      <span class="ps-status" id="psStatus"></span>
    </div>
    ${cen?.descricao ? `<div class="ps-desc">${esc(cen.descricao)}</div>` : ""}
    <div class="ps-abas">${[["painel", "📊 Painel da Safra"], ["param", "⚙️ Parâmetros"], ["talhoes", "🗺️ Talhões e uso"], ["protocolo", "🧪 Protocolo de insumos"]].map(([k, t]) => `<button data-aba="${k}" class="${S.aba === k ? "on" : ""}">${t}</button>`).join("")}</div>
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
  return { params: { precoSoja: 0, prodMeta: 0, manutencao: 0, maoObra: 0, depreciacao: 0, impostosPct: 2.05, perdasPct: 3 },
    culturas: Object.fromEntries(CULTURAS.slice(1).map(c => [c, { unidade: c === "Sorgo" || c === "Milheto" ? "sc" : c === "Pasto" ? "ha" : "t", prod: 0, preco: 0, custoHa: 0 }])),
    usos: [], protocolo: [] };
}

// ============================ PAINEL ============================
function desenharPainel(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = seletorFazendas() + "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return ligarSeletor(corpo); }
  const res = Object.fromEntries(fids.map(f => [f, calcularFazenda(docsCen()[f])]));
  const tot = consolidar(Object.values(res));
  const preco = f => num(docsCen()[f].params?.precoSoja);
  const card = (titulo, r, extra) => `<div class="ps-card"><h4><span>${esc(titulo)}</span><small class="mudo">${fN(r.areaTotal, 0)} ha</small></h4>
    <div class="lin"><span>Área de soja</span><b>${fN(r.soja.area)} ha</b></div>
    <div class="lin"><span>Insumos</span><b>${fR(r.soja.insumosHa)}/ha · ${fN(r.soja.insumosSc, 1, 1)} sc/ha</b></div>
    <div class="lin"><span>Custo direto por saca</span><b>${fR(r.soja.custoSaca)}</b></div>
    <div class="lin"><span>Ponto de equilíbrio</span><b>${fN(r.soja.pontoEquilibrio, 1, 1)} sc/ha</b></div>
    <div class="lin"><span>Margem direta da soja</span><b class="${r.soja.margem >= 0 ? "pos" : "neg"}">${fR0(r.soja.margem)} (${fPct(r.soja.margemPct)})</b></div>
    ${extra || ""}
    <div class="res ${r.resultado >= 0 ? "pos" : "neg"}">${fR0(r.resultado)}</div><div class="mudo" style="font-size:12px">Resultado final (após outras culturas, impostos e depreciação)</div></div>`;
  const outrasTxt = r => r.culturas.filter(c => c.entra).map(c => `<div class="lin"><span>${esc(c.cultura)} (${fN(c.area, 0)} ha)</span><b>${c.consumoInterno ? `${fR(c.custoUnidade)}/${esc(c.unidade)}` : fR0(c.lucro)}</b></div>`).join("");
  corpo.innerHTML = `
    <div class="ps-cards">${fids.map(f => card(nomeFaz(f), res[f], outrasTxt(res[f]))).join("")}${fids.length > 1 ? card("Consolidado", tot) : ""}</div>
    <div class="painel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <h3>Comparativo entre cenários</h3>
      <select id="psMetrica">${[["resultado", "Resultado final (R$)"], ["margem", "Margem direta da soja (R$)"], ["custoHa", "Custo direto da soja (R$/ha)"], ["insumosHa", "Insumos (R$/ha)"], ["custoSaca", "Custo direto por saca (R$/sc)"], ["areaSoja", "Área de soja (ha)"]].map(([k, t]) => `<option value="${k}"${k === S.metrica ? " selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="grafico" style="height:300px"><canvas id="psGraf"></canvas></div></div>
    <div class="painel"><h3>Comparativo de custos de insumos — ${esc(cenAtual().nome)}</h3>${tabelaComparativo(fids, res, preco)}</div>
    <div class="painel"><h3>Resultado por cultura — ${esc(cenAtual().nome)}</h3>${tabelaCulturas(fids, res)}</div>`;
  corpo.querySelector("#psMetrica").onchange = e => { S.metrica = e.target.value; graficoCenarios(); };
  graficoCenarios();
}
function graficoCenarios(){
  if(grafPainel){ grafPainel.destroy(); grafPainel = null; }
  const todos = [...new Set(S.cenarios.flatMap(c => fidsCen(c.id)))].sort((a, b) => nomeFaz(a).localeCompare(nomeFaz(b), "pt-BR"));
  const met = { resultado: r => r.resultado, margem: r => r.soja.margem, custoHa: r => r.soja.custoDiretoHa ?? (r.soja.area ? r.soja.custoDireto / r.soja.area : 0),
    insumosHa: r => r.soja.insumosHa, custoSaca: r => r.soja.custoSaca, areaSoja: r => r.soja.area }[S.metrica];
  const somaveis = ["resultado", "margem", "areaSoja"].includes(S.metrica);
  const labels = todos.map(curtoFaz).concat(todos.length > 1 ? ["Total"] : []);
  const CORES = ["#0369A1", "#F59E0B", "#15803D", "#7C3AED", "#BE123C"];
  const datasets = S.cenarios.map((c, i) => {
    const rs = todos.map(f => docsCen(c.id)[f] ? calcularFazenda(docsCen(c.id)[f]) : null);
    const tot = consolidar(rs.filter(Boolean));
    const totV = somaveis ? rs.reduce((s, r) => s + (r ? met(r) : 0), 0) : met({ ...tot, soja: { ...tot.soja, custoDiretoHa: tot.soja.area ? tot.soja.custoDireto / tot.soja.area : 0 } });
    return { label: c.nome, data: rs.map(r => r ? Math.round(met(r) * 100) / 100 : null).concat(todos.length > 1 ? [Math.round(totV * 100) / 100] : []), backgroundColor: CORES[i % CORES.length], borderRadius: 4, maxBarThickness: 46 };
  });
  const moeda = !["areaSoja"].includes(S.metrica);
  try{
    grafPainel = new Chart(EL.querySelector("#psGraf"), { type: "bar", data: { labels, datasets },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${moeda ? fR(c.raw) : fN(c.raw) + " ha"}` } } },
        scales: { y: { ticks: { callback: v => moeda ? fR0(v) : fN(v, 0) } }, x: { grid: { display: false } } } } });
  }catch(e){}
}
function tabelaComparativo(fids, res, preco){
  const grupos = fids.map(f => `<th class="grp" colspan="4">${esc(curtoFaz(f))}</th>`).join("");
  const sub = fids.map(() => `<th class="num">Total (R$)</th><th class="num">R$/ha</th><th class="num">sc/ha</th><th class="num">%</th>`).join("");
  const val = (f, total, base) => { const a = res[f].soja.area; const rha = a ? total / a : 0; return `<td class="num">${fR(total)}</td><td class="num">${fR(rha)}</td><td class="num">${fN(preco(f) ? rha / preco(f) : 0, 1, 1)}</td><td class="num">${fPct(base ? total / base : 0)}</td>`; };
  const cat = (f, c) => res[f].porCat[c]?.total || 0;
  const def = f => DEFENSIVOS.reduce((s, c) => s + cat(f, c), 0);
  const linha = (rot, fv, base, cls) => `<tr class="${cls || ""}"><td>${rot}</td>${fids.map(f => val(f, fv(f), base(f))).join("")}</tr>`;
  return `<div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Insumos</th>${grupos}</tr><tr><th></th>${sub}</tr></thead><tbody>
    ${linha("Fertilizantes", f => cat(f, "Fertilizantes"), f => res[f].soja.insumos)}
    ${linha("Sementes", f => cat(f, "Sementes"), f => res[f].soja.insumos)}
    ${linha("Defensivos", def, f => res[f].soja.insumos)}
    ${linha("Total insumos", f => res[f].soja.insumos, f => res[f].soja.insumos, "sub")}
    <tr class="cat"><td colspan="${1 + fids.length * 4}">Defensivos</td></tr>
    ${DEFENSIVOS.map(c => linha(c, f => cat(f, c), def)).join("")}
    ${linha("Total defensivos", def, def, "sub")}
  </tbody></table></div><div class="ps-nota">R$/ha = total ÷ área de soja · sc/ha = R$/ha ÷ preço da soja da fazenda · % = participação no total de insumos (ou no total de defensivos).</div>`;
}
function tabelaCulturas(fids, res){
  const rows = fids.map(f => {
    const r = res[f], p = docsCen()[f].params || {};
    const ls = [`<tr><td>${esc(curtoFaz(f))}</td><td>Soja</td><td class="num">${fN(r.soja.area)}</td><td class="num">${fN(p.prodMeta, 1, 0)} sc/ha</td><td class="num">${fR(p.precoSoja)}/sc</td><td class="num">${fR0(r.soja.receita)}</td><td class="num">${fR0(r.soja.custoDireto)}</td><td class="num ${r.soja.margem >= 0 ? "pos" : "neg"}">${fR0(r.soja.margem)}</td><td class="num">${fN(r.soja.producao, 0)} sc</td><td class="num">${fR(r.soja.custoSaca)}/sc</td></tr>`]
      .concat(r.culturas.map(c => `<tr><td></td><td>${esc(c.cultura)}${c.entra ? "" : " <small class='mudo'>(fora da conta)</small>"}</td><td class="num">${fN(c.area)}</td><td class="num">${c.entra ? fN(c.prod, 1, 0) + " " + esc(c.unidade) + "/ha" : ""}</td><td class="num">${c.entra ? (c.preco ? fR(c.preco) + "/" + esc(c.unidade) : "consumo interno") : ""}</td><td class="num">${c.entra ? fR0(c.receita) : ""}</td><td class="num">${c.entra ? fR0(c.custo) : ""}</td><td class="num ${c.lucro >= 0 ? "pos" : "neg"}">${c.entra ? fR0(c.lucro) : ""}</td><td class="num">${c.entra ? fN(c.producao, 0) + " " + esc(c.unidade) : ""}</td><td class="num">${c.entra && c.prod ? fR(c.custoUnidade) + "/" + esc(c.unidade) : ""}</td></tr>`));
    ls.push(`<tr class="sub"><td></td><td>Impostos (${fN(p.impostosPct ?? 2.05, 2, 0)}%) e depreciação</td><td></td><td></td><td></td><td></td><td class="num">${fR0(r.impostos + r.depreciacao)}</td><td></td><td></td><td></td></tr>`);
    ls.push(`<tr class="sub"><td></td><td>Resultado final</td><td class="num">${fN(r.areaTotal)}</td><td></td><td></td><td class="num">${fR0(r.receitaTotal)}</td><td class="num">${fR0(r.soja.custoDireto + r.custoOutras + r.impostos + r.depreciacao)}</td><td class="num ${r.resultado >= 0 ? "pos" : "neg"}">${fR0(r.resultado)}</td><td></td><td class="num">${fR(r.resultadoHa)}/ha</td></tr>`);
    return ls.join("");
  }).join("");
  return `<div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Fazenda</th><th>Cultura</th><th class="num">Área (ha)</th><th class="num">Produtividade</th><th class="num">Preço</th><th class="num">Receita</th><th class="num">Custo</th><th class="num">Lucro</th><th class="num">Produção</th><th class="num">Custo unitário</th></tr></thead><tbody>${rows}</tbody></table></div>
  <div class="ps-nota">Custo da soja = insumos + manutenção + mão de obra (sem depreciação). Culturas com custo e preço zerados (ex.: pasto) ficam fora da conta. Consumo interno mostra o custo por unidade produzida.</div>`;
}

// ============================ PARÂMETROS ============================
const PARAMS = [["precoSoja", "Preço soja (R$/sc)", 2], ["prodMeta", "Produt. meta (sc/ha)", 1], ["manutencao", "Manutenção (R$/ha)", 2], ["maoObra", "Mão de obra (R$/ha)", 2], ["depreciacao", "Depreciação safra (R$)", 2], ["impostosPct", "Impostos (%)", 2], ["perdasPct", "Perdas compras (%)", 1]];
function desenharParametros(corpo){
  const fids = fidsCen();
  corpo.innerHTML = seletorFazendas() + (fids.length ? `
    <div class="painel"><h3>Parâmetros por fazenda — ${esc(cenAtual().nome)}</h3><div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Fazenda</th>${PARAMS.map(([, t]) => `<th class="num">${t}</th>`).join("")}</tr></thead><tbody>
      ${fids.map(f => `<tr><td><b>${esc(nomeFaz(f))}</b></td>${PARAMS.map(([k]) => `<td class="num"><input class="cel n" data-par="${f}|${k}" value="${fIn(docsCen()[f].params?.[k])}"${podeEditar(f) ? "" : " disabled"}></td>`).join("")}</tr>`).join("")}
    </tbody></table></div><div class="ps-nota">Os valores são deste cenário. Para comparar cenários com parâmetros diferentes, mude aqui depois de duplicar.</div></div>
    <div class="painel"><h3>Culturas de rotação — ${esc(curtoFaz(S.fid))}</h3><div class="tab-wrap" style="max-height:none"><table class="ps"><thead><tr><th>Cultura</th><th>Unidade</th><th class="num">Produtividade/ha</th><th class="num">Preço (R$/un.)</th><th class="num">Custo direto (R$/ha)</th><th>Situação</th></tr></thead><tbody>
      ${CULTURAS.slice(1).map(c => { const v = dadoAtual().culturas?.[c] || {}; const ed = podeEditar(S.fid) ? "" : " disabled";
        return `<tr><td><b>${c}</b></td><td><select class="cel" data-cul="${c}|unidade"${ed}>${["sc", "t", "ha"].map(u => `<option${u === (v.unidade || "t") ? " selected" : ""}>${u}</option>`).join("")}</select></td>
          <td class="num"><input class="cel n" data-cul="${c}|prod" value="${fIn(v.prod)}"${ed}></td><td class="num"><input class="cel n" data-cul="${c}|preco" value="${fIn(v.preco)}"${ed}></td>
          <td class="num"><input class="cel n" data-cul="${c}|custoHa" value="${fIn(v.custoHa)}"${ed}></td><td data-sit="${c}">${situacaoCultura(v)}</td></tr>`; }).join("")}
    </tbody></table></div><div class="ps-nota">Preço 0 = consumo interno (entra só o custo). Custo e preço 0 = fica fora da conta (ex.: pasto).</div></div>` : "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>");
  ligarSeletor(corpo);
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
async function desenharTalhoes(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = seletorFazendas() + "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return ligarSeletor(corpo); }
  const f = S.fid, ed = podeEditar(f);
  if(!S.talhoesApp[f]){ try{ S.talhoesApp[f] = await C.listaTalhoes(f); }catch(e){ S.talhoesApp[f] = []; } }
  // linhas = talhão + ordem dentro do talhão (um talhão dividido aparece em mais de uma linha)
  const cens = S.cenarios.filter(c => docsCen(c.id)[f]);
  const chaves = []; const porCen = {};
  cens.forEach(c => {
    const cont = {}; porCen[c.id] = {};
    (docsCen(c.id)[f].usos || []).forEach(u => { const k = normTxt(u.talhao) + "#" + (cont[normTxt(u.talhao)] = (cont[normTxt(u.talhao)] || 0) + 1); porCen[c.id][k] = u; if(!chaves.find(x => x.k === k)) chaves.push({ k, talhao: u.talhao }); });
  });
  const q = normTxt(S.buscaTal);
  let lista = chaves.filter(x => !q || normTxt(x.talhao).includes(q));
  lista.sort((a, b) => String(a.talhao).localeCompare(String(b.talhao), "pt-BR", { numeric: true }) || a.k.localeCompare(b.k));
  const sementes = c => (docsCen(c.id)[f].protocolo || []).filter(l => l.categoria === "Sementes").map(l => l.produto);
  const celulas = (c, x) => {
    const u = porCen[c.id][x.k]; const dis = ed ? "" : " disabled";
    if(!u) return `<td colspan="3" class="mudo" style="text-align:center"><button class="icone" data-poe="${c.id}|${esc(x.talhao)}" title="Incluir neste cenário">＋</button></td>`;
    const soja = normTxt(u.cultura) === "SOJA";
    return `<td class="num"><input class="cel n" style="width:72px" data-uso="${c.id}|${u.id}|areaHa" value="${fIn(u.areaHa)}"${dis}></td>
      <td><select class="cel" data-uso="${c.id}|${u.id}|cultura"${dis}>${CULTURAS.map(k => `<option${k === u.cultura ? " selected" : ""}>${k}</option>`).join("")}</select></td>
      <td><select class="cel var" data-uso="${c.id}|${u.id}|variedade"${soja && ed ? "" : " disabled"}><option value="">${soja ? "(1ª semente)" : "—"}</option>${sementes(c).map(s => `<option${normTxt(s) === normTxt(u.variedade) ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></td>`;
  };
  corpo.innerHTML = seletorFazendas() + `
    <div class="ps-lado"><div>
      <div class="ps-acoes">
        <input id="psBuscaTal" placeholder="Buscar talhão…" value="${esc(S.buscaTal)}" style="width:200px">
        ${ed ? `<input id="psNovoTal" list="psListaTal" placeholder="Talhão para incluir" style="width:200px"><datalist id="psListaTal">${S.talhoesApp[f].map(t => `<option value="${esc(t.nome)}">${t.areaHa ? fN(t.areaHa) + " ha" : ""}</option>`).join("")}</datalist>
        <button class="btn sec" id="psAddTal">+ Incluir talhão</button>` : ""}
      </div>
      <div class="tab-wrap" style="max-height:66vh"><table class="ps" id="psTabTal"><thead>
        <tr><th rowspan="2">Talhão</th>${cens.map(c => `<th class="grp" colspan="3">${esc(c.nome)}</th>`).join("")}<th rowspan="2"></th></tr>
        <tr>${cens.map(() => `<th class="num">Área (ha)</th><th>Cultura</th><th>Variedade (soja)</th>`).join("")}</tr></thead>
        <tbody>${lista.map(x => `<tr><td><b>${esc(x.talhao)}</b>${/#[2-9]/.test(x.k) ? ` <small class="mudo">(parte ${x.k.split("#")[1]})</small>` : ""}${porCen[cens[0]?.id]?.[x.k]?.avulso ? ` <small class="mudo">· só no planejamento</small>` : ""}</td>${cens.map(c => celulas(c, x)).join("")}
          <td>${ed ? `<button class="icone" data-div="${esc(x.talhao)}" title="Dividir o talhão em duas culturas">⫽</button><button class="icone" data-del="${x.k}" title="Tirar do planejamento">🗑️</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="${2 + cens.length * 3}" class="vazio">Nenhum talhão no planejamento.</td></tr>`}</tbody>
        <tfoot><tr><td>Total</td>${cens.map(c => `<td class="num" data-totc="${c.id}"></td><td colspan="2"></td>`).join("")}<td></td></tr></tfoot></table></div>
      <div class="ps-nota">Mude a área, a cultura ou a variedade direto na tabela. “⫽” divide o talhão quando ele tem duas culturas no mesmo cenário (ajuste a área de cada parte). Variedade vazia usa a primeira semente do protocolo.</div>
    </div><div id="psResumoTal"></div></div>`;
  ligarSeletor(corpo);
  resumoTalhoes(cens, f);
  corpo.querySelector("#psBuscaTal").oninput = e => { S.buscaTal = e.target.value; const pos = e.target.selectionStart; desenharTalhoes(corpo).then(() => { const i = corpo.querySelector("#psBuscaTal"); i.focus(); i.setSelectionRange(pos, pos); }); };
  corpo.querySelectorAll("[data-uso]").forEach(i => i.onchange = () => {
    const [cid, id, k] = i.dataset.uso.split("|"); const u = docsCen(cid)[f].usos.find(x => x.id === id); if(!u) return;
    antesDeMudar(cid, f);
    u[k] = k === "areaHa" ? parse(i.value) : (i.value || null);
    if(k === "areaHa") i.value = fIn(u.areaHa);
    if(k === "cultura"){ const v = i.closest("td").nextElementSibling.querySelector("select"); const soja = normTxt(u.cultura) === "SOJA"; v.disabled = !soja; if(!soja){ u.variedade = null; v.value = ""; } v.options[0].textContent = soja ? "(1ª semente)" : "—"; }
    agendarSalvar(cid, f); resumoTalhoes(cens, f);
  });
  const addTal = corpo.querySelector("#psAddTal");
  if(addTal) addTal.onclick = () => {
    const nome = corpo.querySelector("#psNovoTal").value.trim(); if(!nome) return;
    const t = S.talhoesApp[f].find(x => normTxt(x.nome) === normTxt(nome));
    cens.forEach(c => { antesDeMudar(c.id, f); (docsCen(c.id)[f].usos ||= []).push({ id: novoId(), talhao: t?.nome || nome, areaHa: num(t?.areaHa), cultura: "Soja", variedade: null, ...(t ? {} : { avulso: true }) }); agendarSalvar(c.id, f); });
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
    if(!confirm(`Tirar o talhão ${tal}${/#[2-9]/.test(k) ? " (parte " + k.split("#")[1] + ")" : ""} do planejamento, em todos os cenários?`)) return;
    cens.forEach(c => { const u = porCen[c.id][k]; if(!u) return; antesDeMudar(c.id, f); docsCen(c.id)[f].usos = docsCen(c.id)[f].usos.filter(x => x !== u); agendarSalvar(c.id, f); });
    desenharTalhoes(corpo);
  });
}
function resumoTalhoes(cens, f){
  const box = EL.querySelector("#psResumoTal"); if(!box) return;
  box.innerHTML = cens.map(c => {
    const usos = docsCen(c.id)[f].usos || [], tot = usos.reduce((s, u) => s + num(u.areaHa), 0);
    const por = {}; usos.forEach(u => por[u.cultura] = (por[u.cultura] || 0) + num(u.areaHa));
    const td = EL.querySelector(`[data-totc="${c.id}"]`); if(td) td.textContent = fN(tot);
    return `<div class="painel" style="padding:12px 14px"><h3 style="font-size:14px;margin-bottom:8px">${esc(c.nome)}</h3><table class="ps"><tbody>${CULTURAS.filter(k => por[k]).map(k => `<tr><td>${k}</td><td class="num">${fN(por[k])} ha</td><td class="num">${fPct(tot ? por[k] / tot : 0)}</td></tr>`).join("")}
      <tr class="sub"><td>Total</td><td class="num">${fN(tot)} ha</td><td class="num">100%</td></tr></tbody></table></div>`;
  }).join("");
}

// ============================ PROTOCOLO ============================
const COLS_PROTO = [["posicionamento", "Posicion."], ["funcao", "Função"], ["produto", "Produto"], ["unidade", "Un."], ["dose", "Dose/ha", 1], ["aplicacoes", "Nº aplic.", 1], ["preco", "Preço unit. (R$)", 1], ["rha", "R$/ha", 1], ["sc", "sc/ha", 1], ["pct", "% do total", 1], ["total", "Total (R$)", 1]];
function desenharProtocolo(corpo){
  const fids = fidsCen();
  if(!fids.length){ corpo.innerHTML = seletorFazendas() + "<div class='vazio'>Nenhuma fazenda neste cenário ainda.</div>"; return ligarSeletor(corpo); }
  const f = S.fid, d = dadoAtual(), ed = podeEditar(f);
  const outros = S.cenarios.filter(c => c.id !== S.cenId);
  corpo.innerHTML = seletorFazendas() + `
    <div class="ps-acoes">
      <select id="psFiltroCat"><option value="">Todas as categorias</option>${CATEGORIAS.map(c => `<option${c === S.filtroCat ? " selected" : ""}>${c}</option>`).join("")}</select>
      <input id="psBusca" placeholder="Buscar produto ou posicionamento…" value="${esc(S.busca)}" style="width:240px">
      ${ed ? `<button class="btn sec" id="psAddLinha">+ Linha</button>
      <select id="psCopiarDe"><option value="">Copiar protocolo de outra fazenda…</option>${fids.filter(x => x !== f).map(x => `<option value="${x}">${esc(nomeFaz(x))}</option>`).join("")}</select>
      ${outros.length ? `<select id="psCopiarPara"><option value="">Copiar para outro cenário…</option>${outros.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join("")}</select>` : ""}` : ""}
      <span class="mudo" id="psAreaSoja"></span>
    </div>
    <div class="tab-wrap" style="max-height:68vh"><table class="ps" id="psTabProto"><thead><tr><th>Categoria</th>${COLS_PROTO.map(([k, t, n]) => `<th class="${n ? "num" : ""}" data-ord="${k}">${t}${S.ordem?.k === k ? (S.ordem.asc ? " ▲" : " ▼") : ""}</th>`).join("")}<th></th></tr></thead><tbody></tbody><tfoot></tfoot></table></div>
    <datalist id="psListaProd">${S.catalogo.map(p => `<option value="${esc(p.nome)}">${esc(p.ingredienteAtivo || "")}</option>`).join("")}</datalist>
    <datalist id="psListaPos">${POSICIONAMENTOS.map(p => `<option value="${esc(p)}">`).join("")}</datalist>
    <div class="ps-nota">Custo da linha (R$/ha) = dose × nº de aplicações × preço. Nº de aplicações aceita fração (0,6 = 60% da área); com 0 o produto fica como opção, sem custo. Sementes: área de cada talhão × dose da variedade × preço (dose em embalagem/ha, ex.: 240 mil sementes ÷ 5 milhões por bag = 0,048).</div>`;
  ligarSeletor(corpo);
  corpo.querySelector("#psFiltroCat").onchange = e => { S.filtroCat = e.target.value; linhasProtocolo(corpo); };
  corpo.querySelector("#psBusca").oninput = e => { S.busca = e.target.value; linhasProtocolo(corpo); };
  corpo.querySelectorAll("[data-ord]").forEach(th => th.onclick = () => { const k = th.dataset.ord; S.ordem = S.ordem?.k === k ? (S.ordem.asc ? { k, asc: false } : null) : { k, asc: true }; desenharProtocolo(corpo); });
  if(ed){
    corpo.querySelector("#psAddLinha").onclick = () => { antesDeMudar(S.cenId, f); (d.protocolo ||= []).push({ id: novoId(), categoria: S.filtroCat || "Herbicidas", posicionamento: "", funcao: "", produto: "", unidade: "L", dose: 0, aplicacoes: 1, preco: 0 }); agendarSalvar(S.cenId, f); S.busca = ""; corpo.querySelector("#psBusca").value = ""; linhasProtocolo(corpo, true); };
    corpo.querySelector("#psCopiarDe").onchange = e => {
      const de = e.target.value; e.target.value = ""; if(!de) return;
      if(!confirm(`Substituir o protocolo de ${curtoFaz(f)} (${cenAtual().nome}) pelo de ${curtoFaz(de)}? Dá para voltar com “Desfazer”.`)) return;
      antesDeMudar(S.cenId, f); d.protocolo = JSON.parse(JSON.stringify(docsCen()[de].protocolo || [])).map(l => ({ ...l, id: novoId() })); agendarSalvar(S.cenId, f); linhasProtocolo(corpo);
    };
    const para = corpo.querySelector("#psCopiarPara");
    if(para) para.onchange = e => {
      const cid = e.target.value; e.target.value = ""; if(!cid) return; const cn = S.cenarios.find(c => c.id === cid);
      if(!confirm(`Copiar este protocolo para ${curtoFaz(f)} no ${cn.nome}? O protocolo de lá será substituído.`)) return;
      if(!docsCen(cid)[f]){ antesDeMudar(cid, f); (S.docs[cid] ||= {})[f] = { ...JSON.parse(JSON.stringify(d)), protocolo: [] }; }
      else antesDeMudar(cid, f);
      docsCen(cid)[f].protocolo = JSON.parse(JSON.stringify(d.protocolo || [])).map(l => ({ ...l, id: novoId() })); agendarSalvar(cid, f);
      marcarSalvo(`Protocolo copiado para o ${cn.nome}.`);
    };
  }
  linhasProtocolo(corpo);
}
function linhasProtocolo(corpo, focarUltima){
  const f = S.fid, d = dadoAtual(), ed = podeEditar(f), dis = ed ? "" : " disabled";
  const r = calcularFazenda(d), preco = num(d.params?.precoSoja);
  const porId = Object.fromEntries(r.linhas.map(l => [l.id, l]));
  corpo.querySelector("#psAreaSoja").innerHTML = `Área de soja: <b>${fN(r.soja.area)} ha</b> · preço ${fR(preco)}/sc`;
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
  const cats = CATEGORIAS.filter(c => visiveis.some(l => l.categoria === c)).concat([...new Set(visiveis.map(l => l.categoria))].filter(c => !CATEGORIAS.includes(c)));
  corpo.querySelector("#psTabProto tbody").innerHTML = cats.map(c => {
    const pc = r.porCat[c] || { rha: 0, sc: 0, pct: 0, total: 0 };
    return `<tr class="cat"><td colspan="${COLS_PROTO.length + 2}">${esc(c)}</td></tr>` + ordenar(visiveis.filter(l => l.categoria === c)).map(linha).join("") +
      `<tr class="sub" data-subcat="${esc(c)}"><td colspan="8">Subtotal ${esc(c)}</td><td class="num">${fR(pc.rha)}</td><td class="num">${fN(pc.sc, 2)}</td><td class="num">${fPct(pc.pct)}</td><td class="num">${fR(pc.total)}</td><td></td></tr>`;
  }).join("") || `<tr><td colspan="${COLS_PROTO.length + 2}" class="vazio">Nenhuma linha${S.filtroCat || S.busca ? " com esse filtro" : " no protocolo"}.</td></tr>`;
  corpo.querySelector("#psTabProto tfoot").innerHTML = `<tr><td colspan="8">Total de insumos${r.semSemente ? ` <small>(⚠ ${fN(r.semSemente)} ha de soja sem semente no protocolo)</small>` : ""}</td><td class="num">${fR(r.soja.insumosHa)}</td><td class="num">${fN(r.soja.insumosSc, 2)}</td><td class="num">100%</td><td class="num">${fR(r.soja.insumos)}</td><td></td></tr>`;
  ligarLinhas(corpo);
  if(focarUltima){ const ult = corpo.querySelector("#psTabProto tbody tr[data-row]:last-of-type") || [...corpo.querySelectorAll("#psTabProto tbody tr[data-row]")].pop(); ult?.querySelector("[data-pl$='|produto']")?.focus(); }
}
function ligarLinhas(corpo){
  const f = S.fid, d = dadoAtual();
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
  const r = calcularFazenda(dadoAtual());
  r.linhas.forEach(l => { const tr = corpo.querySelector(`tr[data-row="${l.id}"]`); if(!tr) return;
    tr.querySelector("[data-c=rha]").textContent = fR(l.rha); tr.querySelector("[data-c=sc]").textContent = fN(l.sc, 2);
    tr.querySelector("[data-c=pct]").textContent = fPct(l.pct); tr.querySelector("[data-c=total]").textContent = fR(l.total); });
  corpo.querySelectorAll("[data-subcat]").forEach(tr => { const pc = r.porCat[tr.dataset.subcat] || {}; const td = tr.querySelectorAll("td");
    td[1].textContent = fR(pc.rha); td[2].textContent = fN(pc.sc, 2); td[3].textContent = fPct(pc.pct); td[4].textContent = fR(pc.total); });
  const ft = corpo.querySelectorAll("#psTabProto tfoot td");
  if(ft.length > 4){ ft[1].textContent = fR(r.soja.insumosHa); ft[2].textContent = fN(r.soja.insumosSc, 2); ft[4].textContent = fR(r.soja.insumos); }
}
