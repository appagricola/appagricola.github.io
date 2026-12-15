// Dicas de uso: ícone ⓘ que mostra uma explicação ao passar o mouse (PC) ou ao tocar (celular).
// Uso: em qualquer HTML, dica("texto") devolve o ícone; ou qualquer elemento com data-dica="texto".
(function(){
  if(window.dica) return;
  const css = `
.dica-i{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;
  border:1.3px solid currentColor;font:700 10px/1 system-ui,sans-serif;font-style:normal;opacity:.55;cursor:help;
  margin-left:4px;vertical-align:middle;user-select:none;flex:none;text-transform:none;letter-spacing:0}
.dica-i:hover,.dica-i:focus{opacity:1;outline:none}
#dicaBalao{position:fixed;z-index:9999;max-width:320px;background:#0B2540;color:#fff;font:400 12.5px/1.45 system-ui,sans-serif;
  padding:9px 11px;border-radius:9px;box-shadow:0 6px 20px rgba(0,0,0,.25);pointer-events:none;opacity:0;transition:opacity .12s;
  white-space:normal;text-align:left;text-transform:none;letter-spacing:0}
#dicaBalao.on{opacity:1}
#dicaBalao b{color:#FDE68A;font-weight:600}
details.como-usar{background:#F0F7FF;border:1px solid #CFE2F6;border-radius:10px;padding:8px 12px;margin:10px 0;font-size:13px;color:#1E3A5F}
details.como-usar summary{cursor:pointer;font-weight:600;list-style:none}
details.como-usar summary::-webkit-details-marker{display:none}
details.como-usar summary::before{content:"ℹ️ "}
details.como-usar[open] summary{margin-bottom:6px}
details.como-usar ul{margin:4px 0 2px 18px;padding:0}
details.como-usar li{margin:3px 0;line-height:1.45}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  const escA = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  window.dica = txt => `<span class="dica-i" tabindex="0" data-dica="${escA(txt)}">i</span>`;
  // Caixa recolhível "Como usar" com lista de itens
  window.comoUsar = (titulo, itens) => `<details class="como-usar"><summary>${titulo}</summary><ul>${itens.map(i => `<li>${i}</li>`).join("")}</ul></details>`;

  let balao, atual = null, fixo = false;
  const fmt = t => escA(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
  function mostrar(el){
    const t = el.getAttribute("data-dica"); if(!t) return;
    if(!balao){ balao = document.createElement("div"); balao.id = "dicaBalao"; document.body.appendChild(balao); }
    balao.innerHTML = fmt(t); atual = el;
    const r = el.getBoundingClientRect(), b = balao.getBoundingClientRect();
    let x = r.left + r.width / 2 - b.width / 2, y = r.bottom + 8;
    x = Math.max(8, Math.min(x, innerWidth - b.width - 8));
    if(y + b.height > innerHeight - 8) y = r.top - b.height - 8;
    balao.style.left = x + "px"; balao.style.top = Math.max(8, y) + "px";
    balao.classList.add("on");
  }
  function esconder(){ if(balao) balao.classList.remove("on"); atual = null; fixo = false; }
  const alvo = e => e.target.closest && e.target.closest("[data-dica]");
  document.addEventListener("mouseover", e => { const el = alvo(e); if(el && !fixo) mostrar(el); });
  document.addEventListener("mouseout", e => { const el = alvo(e); if(el && el === atual && !fixo && !el.contains(e.relatedTarget)) esconder(); });
  document.addEventListener("focusin", e => { const el = alvo(e); if(el) mostrar(el); });
  document.addEventListener("focusout", e => { if(alvo(e) && !fixo) esconder(); });
  // Toque/clique no ícone: fixa o balão (celular) sem disparar o clique do elemento de baixo (ex.: ordenar coluna)
  document.addEventListener("click", e => {
    const el = e.target.closest && e.target.closest(".dica-i");
    if(el){ e.stopPropagation(); e.preventDefault(); if(atual === el && fixo){ esconder(); } else { mostrar(el); fixo = true; } return; }
    if(fixo) esconder();
  }, true);
  addEventListener("scroll", () => { if(!fixo) esconder(); else if(atual) mostrar(atual); }, true);
})();
