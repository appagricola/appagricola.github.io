// Planejamento de Safra: cálculos de um cenário (sem acesso ao banco, só contas).
// Fórmulas combinadas com o usuário; mudar aqui muda o painel, o protocolo e os relatórios.

export const CULTURAS = ["Soja", "Milho silagem", "Milho toplage", "Sorgo", "Milheto", "Capim silagem", "Pasto"];
export const CATEGORIAS = ["Fertilizantes", "Sementes", "Herbicidas", "Inseticidas", "Fungicidas", "Foliares", "Adjuvantes", "Especialidades"];
export const DEFENSIVOS = ["Herbicidas", "Inseticidas", "Fungicidas", "Foliares", "Adjuvantes", "Especialidades"];
export const POSICIONAMENTOS = ["PL", "DES1", "DES2", "PRÉ", "POS1", "POS2", "FUN1", "FUN2", "FUN3", "FUN4", "VEG", "DCOL", "Dessecação de colheita", "TS"];
export const UNIDADES = ["L", "kg", "t", "bag", "sc", "dose", "kit"];

const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const normTxt = t => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "").toUpperCase();
const ehSoja = u => normTxt(u.cultura) === "SOJA";

// custo de uma linha do protocolo em R$/ha (sementes não entram aqui: são por talhão)
export const custoLinhaHa = l => n(l.dose) * n(l.aplicacoes) * n(l.preco);

// semente usada num talhão de soja: a da variedade do talhão; sem variedade, a primeira semente do protocolo
export function sementeDoTalhao(protocolo, variedade){
  const sem = protocolo.filter(l => l.categoria === "Sementes");
  return (variedade && sem.find(l => normTxt(l.produto) === normTxt(variedade))) || sem[0] || null;
}

// d = { params, culturas, usos, protocolo }
export function calcularFazenda(d){
  const p = d.params || {}, usos = d.usos || [], proto = d.protocolo || [];
  const preco = n(p.precoSoja), prod = n(p.prodMeta);
  const areaSoja = usos.filter(ehSoja).reduce((s, u) => s + n(u.areaHa), 0);
  const areaTotal = usos.reduce((s, u) => s + n(u.areaHa), 0);

  // sementes por talhão
  const sementes = {}; // produto -> { area, qtd, valor, linha }
  let semSemente = 0;
  usos.filter(ehSoja).forEach(u => {
    const l = sementeDoTalhao(proto, u.variedade);
    if(!l){ semSemente += n(u.areaHa); return; }
    const s = sementes[l.produto] ||= { area: 0, qtd: 0, valor: 0, linha: l };
    s.area += n(u.areaHa); s.qtd += n(u.areaHa) * n(l.dose); s.valor += n(u.areaHa) * n(l.dose) * n(l.preco);
  });

  // linhas do protocolo com custo
  const linhas = proto.map(l => {
    if(l.categoria === "Sementes"){
      const s = sementes[l.produto];
      const total = s && s.linha === l ? s.valor : 0, area = s && s.linha === l ? s.area : 0;
      return { ...l, area, rha: areaSoja ? total / areaSoja : 0, total, volume: s && s.linha === l ? s.qtd : 0 };
    }
    const rha = custoLinhaHa(l);
    return { ...l, area: areaSoja, rha, total: rha * areaSoja, volume: n(l.dose) * n(l.aplicacoes) * areaSoja };
  });
  const porCat = {};
  linhas.forEach(l => { const c = porCat[l.categoria] ||= { total: 0 }; c.total += l.total; });
  Object.values(porCat).forEach(c => { c.rha = areaSoja ? c.total / areaSoja : 0; c.sc = preco ? c.rha / preco : 0; });
  const insumos = linhas.reduce((s, l) => s + l.total, 0);
  const defensivos = DEFENSIVOS.reduce((s, c) => s + (porCat[c]?.total || 0), 0);
  Object.values(porCat).forEach(c => { c.pct = insumos ? c.total / insumos : 0; });
  linhas.forEach(l => { l.sc = preco ? l.rha / preco : 0; l.pct = insumos ? l.total / insumos : 0; });

  // soja
  const insumosHa = areaSoja ? insumos / areaSoja : 0;
  const operacao = (n(p.manutencao) + n(p.maoObra)) * areaSoja;
  const custoDireto = insumos + operacao;
  const custoDiretoHa = areaSoja ? custoDireto / areaSoja : 0;
  const producao = areaSoja * prod;
  const receitaSoja = producao * preco;
  const soja = {
    area: areaSoja, insumos, insumosHa, insumosSc: preco ? insumosHa / preco : 0, defensivos,
    manutencao: n(p.manutencao) * areaSoja, maoObra: n(p.maoObra) * areaSoja,
    custoDireto, custoDiretoHa, producao, receita: receitaSoja, margem: receitaSoja - custoDireto,
    margemPct: receitaSoja ? (receitaSoja - custoDireto) / receitaSoja : 0,
    custoSaca: producao ? custoDireto / producao : 0,
    pontoEquilibrio: preco ? custoDiretoHa / preco : 0
  };

  // outras culturas (rotação)
  const outras = {};
  usos.filter(u => !ehSoja(u)).forEach(u => { outras[u.cultura] = (outras[u.cultura] || 0) + n(u.areaHa); });
  const culturas = Object.entries(outras).map(([cultura, area]) => {
    const c = (d.culturas || {})[cultura] || {};
    const entra = n(c.custoHa) !== 0 || n(c.preco) !== 0;
    const custo = entra ? area * n(c.custoHa) : 0, producaoC = area * n(c.prod), receita = entra ? producaoC * n(c.preco) : 0;
    return { cultura, area, entra, unidade: c.unidade || "", prod: n(c.prod), preco: n(c.preco), custoHa: n(c.custoHa),
      custo, producao: producaoC, receita, lucro: receita - custo, consumoInterno: entra && n(c.preco) === 0,
      custoUnidade: n(c.prod) ? n(c.custoHa) / n(c.prod) : 0 };
  });
  const custoOutras = culturas.reduce((s, c) => s + c.custo, 0);
  const receitaOutras = culturas.reduce((s, c) => s + c.receita, 0);

  const receitaTotal = receitaSoja + receitaOutras;
  const impostos = receitaTotal * n(p.impostosPct ?? 2.05) / 100;
  const depreciacao = n(p.depreciacao);
  const resultado = receitaTotal - custoDireto - custoOutras - impostos - depreciacao;
  return { areaTotal, soja, culturas, linhas, porCat, sementes, semSemente, receitaTotal, custoOutras, receitaOutras,
    impostos, depreciacao, resultado, resultadoHa: areaTotal ? resultado / areaTotal : 0 };
}

// soma de várias fazendas (consolidado do cenário)
export function consolidar(lista){
  const s = k => lista.reduce((a, r) => a + (r ? k(r) : 0), 0);
  const area = s(r => r.soja.area), producao = s(r => r.soja.producao), receita = s(r => r.soja.receita), custoDireto = s(r => r.soja.custoDireto), insumos = s(r => r.soja.insumos);
  const preco = producao ? receita / producao : 0;
  return {
    soja: { area, producao, receita, custoDireto, insumos, insumosHa: area ? insumos / area : 0, insumosSc: area && preco ? insumos / area / preco : 0,
      margem: receita - custoDireto, margemPct: receita ? (receita - custoDireto) / receita : 0,
      custoSaca: producao ? custoDireto / producao : 0, pontoEquilibrio: area && preco ? custoDireto / area / preco : 0, preco },
    areaTotal: s(r => r.areaTotal), receitaTotal: s(r => r.receitaTotal), custoOutras: s(r => r.custoOutras),
    impostos: s(r => r.impostos), depreciacao: s(r => r.depreciacao), resultado: s(r => r.resultado)
  };
}
