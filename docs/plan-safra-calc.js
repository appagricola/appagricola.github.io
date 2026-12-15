// Planejamento de Safra: cálculos de um cenário (sem acesso ao banco, só contas).
// Culturas principais (soja, milho safrinha) têm protocolo de insumos e parâmetros próprios;
// as demais (silagem, toplage, sorgo, pasto…) entram com produtividade, preço e custo por hectare.
// Um talhão pode ter uma cultura na 1ª safra e outra na 2ª, na mesma área.

export const PRINCIPAIS = ["Soja", "Milho safrinha", "Sorgo", "Milheto"];
export const CULTURAS = ["Soja", "Milho safrinha", "Milho silagem", "Milho toplage", "Sorgo", "Milheto", "Capim silagem", "Pasto"];
export const ROTACAO = CULTURAS.filter(c => !PRINCIPAIS.includes(c));
export const CATEGORIAS = ["Fertilizantes", "Corretivos", "Sementes", "Consórcio e cobertura", "Herbicidas", "Inseticidas", "Fungicidas", "Foliares", "Adjuvantes", "Especialidades"];
export const DEFENSIVOS = ["Herbicidas", "Inseticidas", "Fungicidas", "Foliares", "Adjuvantes", "Especialidades"];
export const POSICIONAMENTOS = ["PL", "TS", "DES1", "DES2", "PRÉ", "POS1", "POS2", "FUN1", "FUN2", "FUN3", "FUN4", "VEG", "DCOL", "Dessecação de colheita"];
export const UNIDADES = ["L", "kg", "t", "bag", "sc", "dose", "kit"];

const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const normTxt = t => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "").toUpperCase();
export const ehPrincipal = c => PRINCIPAIS.some(p => normTxt(p) === normTxt(c));
const chavePrincipal = c => PRINCIPAIS.find(p => normTxt(p) === normTxt(c));

export const principalVazia = () => ({ preco: 0, prod: 0, manutencao: 0, maoObra: 0, outrosHa: 0, protocolo: [] });

// documento no formato antigo (só soja) → formato novo; não mexe no que já está no formato novo
export function migrar(d){
  if(!d) return d;
  d.principais ||= {};
  if(!d.principais.Soja && (d.protocolo || d.params?.precoSoja != null)){
    const p = d.params || {};
    d.principais.Soja = { preco: n(p.precoSoja), prod: n(p.prodMeta), manutencao: n(p.manutencao), maoObra: n(p.maoObra), protocolo: d.protocolo || [] };
    d.params = { depreciacao: n(p.depreciacao), impostosPct: p.impostosPct ?? 2.05, perdasPct: p.perdasPct ?? 3 };
  }
  delete d.protocolo;
  // sorgo e milheto eram culturas de rotação (só custo por hectare): viram principais e o custo antigo vai para "outros custos"
  ["Sorgo", "Milheto"].forEach(c => {
    const r = d.culturas?.[c];
    if(!d.principais[c] && r && (n(r.custoHa) || n(r.preco) || n(r.prod)))
      d.principais[c] = { preco: n(r.preco), prod: n(r.prod), manutencao: 0, maoObra: 0, outrosHa: n(r.custoHa), protocolo: [] };
  });
  PRINCIPAIS.forEach(c => { d.principais[c] ||= principalVazia(); d.principais[c].protocolo ||= []; });
  d.params ||= { depreciacao: 0, impostosPct: 2.05, perdasPct: 3 };
  d.culturas ||= {};
  d.usos ||= [];
  return d;
}

// custo de uma linha do protocolo em R$/ha (sementes não entram aqui: são por talhão)
export const custoLinhaHa = l => n(l.dose) * n(l.aplicacoes) * n(l.preco);

// semente de um talhão: a da variedade; sem variedade, a primeira semente do protocolo
export function sementeDoTalhao(protocolo, variedade){
  const sem = protocolo.filter(l => l.categoria === "Sementes");
  return (variedade && sem.find(l => normTxt(l.produto) === normTxt(variedade))) || sem[0] || null;
}

// plantios de cada cultura: [{ area, variedade, talhao, safra }]
export function plantios(usos){
  const m = {};
  (usos || []).forEach(u => {
    if(u.cultura) (m[u.cultura] ||= []).push({ area: n(u.areaHa), variedade: u.variedade, talhao: u.talhao, safra: 1 });
    if(u.cultura2) (m[u.cultura2] ||= []).push({ area: n(u.areaHa), variedade: u.variedade2, talhao: u.talhao, safra: 2 });
  });
  return m;
}

// uma cultura principal: insumos pelo protocolo, custo direto, receita, margem
export function calcularPrincipal(P, lista){
  P ||= principalVazia();
  const proto = P.protocolo || [], preco = n(P.preco), prod = n(P.prod);
  const area = (lista || []).reduce((s, x) => s + x.area, 0);
  const sementes = {}; let semSemente = 0;
  (lista || []).forEach(x => {
    const l = sementeDoTalhao(proto, x.variedade);
    if(!l){ semSemente += x.area; return; }
    const s = sementes[l.id || l.produto] ||= { area: 0, qtd: 0, valor: 0 };
    s.area += x.area; s.qtd += x.area * n(l.dose); s.valor += x.area * n(l.dose) * n(l.preco);
  });
  const linhas = proto.map(l => {
    if(l.categoria === "Sementes"){ const s = sementes[l.id || l.produto] || { area: 0, qtd: 0, valor: 0 }; return { ...l, area: s.area, rha: area ? s.valor / area : 0, total: s.valor, volume: s.qtd }; }
    const rha = custoLinhaHa(l);
    return { ...l, area, rha, total: rha * area, volume: n(l.dose) * n(l.aplicacoes) * area };
  });
  const insumos = linhas.reduce((s, l) => s + l.total, 0);
  const porCat = {};
  linhas.forEach(l => { (porCat[l.categoria] ||= { total: 0 }).total += l.total; });
  Object.values(porCat).forEach(c => { c.rha = area ? c.total / area : 0; c.sc = preco ? c.rha / preco : 0; c.pct = insumos ? c.total / insumos : 0; });
  linhas.forEach(l => { l.sc = preco ? l.rha / preco : 0; l.pct = insumos ? l.total / insumos : 0; });
  const defensivos = DEFENSIVOS.reduce((s, c) => s + (porCat[c]?.total || 0), 0);
  const insumosHa = area ? insumos / area : 0;
  const manutencao = n(P.manutencao) * area, maoObra = n(P.maoObra) * area, outros = n(P.outrosHa) * area;
  const custoDireto = insumos + manutencao + maoObra + outros;
  const custoDiretoHa = area ? custoDireto / area : 0;
  const producao = area * prod, receita = producao * preco;
  return { area, preco, prod, linhas, porCat, sementes, semSemente, insumos, insumosHa, insumosSc: preco ? insumosHa / preco : 0, defensivos,
    manutencao, maoObra, outros, custoDireto, custoDiretoHa, producao, receita, margem: receita - custoDireto,
    margemPct: receita ? (receita - custoDireto) / receita : 0, custoSaca: producao ? custoDireto / producao : 0,
    pontoEquilibrio: preco ? custoDiretoHa / preco : 0 };
}

// d = { params, principais, culturas, usos }
export function calcularFazenda(d){
  d = migrar(d);
  const p = d.params || {};
  const pl = plantios(d.usos);
  const principais = {};
  PRINCIPAIS.forEach(c => { const k = Object.keys(pl).find(x => normTxt(x) === normTxt(c)); principais[c] = calcularPrincipal(d.principais[c], k ? pl[k] : []); });
  const culturas = Object.entries(pl).filter(([c]) => !ehPrincipal(c)).map(([cultura, lista]) => {
    const area = lista.reduce((s, x) => s + x.area, 0);
    const c = (d.culturas || {})[cultura] || {};
    const entra = n(c.custoHa) !== 0 || n(c.preco) !== 0;
    const custo = entra ? area * n(c.custoHa) : 0, producao = area * n(c.prod), receita = entra ? producao * n(c.preco) : 0;
    return { cultura, area, entra, unidade: c.unidade || "", prod: n(c.prod), preco: n(c.preco), custoHa: n(c.custoHa),
      custo, producao, receita, lucro: receita - custo, consumoInterno: entra && n(c.preco) === 0, custoUnidade: n(c.prod) ? n(c.custoHa) / n(c.prod) : 0 };
  });
  const custoPrincipais = Object.values(principais).reduce((s, r) => s + r.custoDireto, 0);
  const receitaPrincipais = Object.values(principais).reduce((s, r) => s + r.receita, 0);
  const custoOutras = culturas.reduce((s, c) => s + c.custo, 0);
  const receitaOutras = culturas.reduce((s, c) => s + c.receita, 0);
  const receitaTotal = receitaPrincipais + receitaOutras;
  const impostos = receitaTotal * n(p.impostosPct ?? 2.05) / 100;
  const depreciacao = n(p.depreciacao);
  const resultado = receitaTotal - custoPrincipais - custoOutras - impostos - depreciacao;
  const areaTotal = (d.usos || []).reduce((s, u) => s + n(u.areaHa), 0); // área física: a 2ª safra usa a mesma área
  const area2 = (d.usos || []).filter(u => u.cultura2).reduce((s, u) => s + n(u.areaHa), 0);
  return { areaTotal, area2, principais, culturas, custoPrincipais, receitaPrincipais, custoOutras, receitaOutras,
    receitaTotal, impostos, depreciacao, resultado, resultadoHa: areaTotal ? resultado / areaTotal : 0 };
}

// soma de várias fazendas (consolidado do cenário)
export function consolidar(lista){
  lista = lista.filter(Boolean);
  const s = f => lista.reduce((a, r) => a + f(r), 0);
  const principais = {};
  PRINCIPAIS.forEach(c => {
    const g = k => s(r => r.principais[c][k]);
    const area = g("area"), producao = g("producao"), receita = g("receita"), custoDireto = g("custoDireto"), insumos = g("insumos");
    const preco = producao ? receita / producao : 0;
    principais[c] = { area, producao, receita, custoDireto, insumos, preco, insumosHa: area ? insumos / area : 0, insumosSc: area && preco ? insumos / area / preco : 0,
      custoDiretoHa: area ? custoDireto / area : 0, margem: receita - custoDireto, margemPct: receita ? (receita - custoDireto) / receita : 0,
      custoSaca: producao ? custoDireto / producao : 0, pontoEquilibrio: area && preco ? custoDireto / area / preco : 0 };
  });
  return { principais, areaTotal: s(r => r.areaTotal), area2: s(r => r.area2), receitaTotal: s(r => r.receitaTotal), custoOutras: s(r => r.custoOutras),
    impostos: s(r => r.impostos), depreciacao: s(r => r.depreciacao), resultado: s(r => r.resultado), culturas: [] };
}
