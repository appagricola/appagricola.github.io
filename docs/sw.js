// Service worker simples - só guarda o "casco" do app (HTML/CSS/JS) para abrir
// offline. Os dados em si (Firestore) têm o próprio cache/fila offline do SDK,
// isso aqui não mexe nisso.
const CACHE = "appagro-shell-v3";
const SHELL = ["./index.html", "./escritorio.html", "./dicas.js", "./manifest.json", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Nunca cacheia chamadas ao Firebase/Firestore/Storage - isso é tráfego de dados,
  // só o casco do app (arquivos estáticos) passa por aqui.
  if (url.origin !== location.origin) return;

  // Network-first: enquanto o celular/PC está online, sempre busca a versão mais
  // nova direto do servidor (e atualiza o cache); só usa o que está guardado
  // quando a rede falha (sem sinal, no campo). Assim nunca fica preso numa
  // versão antiga do app enquanto a gente está testando/atualizando.
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});

// ---------- Avisos (notificação push) de desmatamento e queimadas ----------
// O robô manda uma mensagem "só dados" pelo Firebase Cloud Messaging; aqui a gente
// mostra a notificação, mesmo com o app fechado.
self.addEventListener("push", (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (err) { p = { data: { corpo: e.data && e.data.text() } }; }
  const d = p.data || p.notification || {};
  const titulo = d.titulo || d.title || "APP-AGRO";
  e.waitUntil(self.registration.showNotification(titulo, {
    body: d.corpo || d.body || "",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: "alerta-" + (d.fazenda || "geral") + "-" + Date.now(),
    renotify: true,
    requireInteraction: true,
    vibrate: [300, 150, 300, 150, 300],
    data: { url: d.url || "./" }
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((lista) => {
    for (const c of lista) {
      if (c.url.includes("appagricola.github.io") || c.url.includes(location.origin)) { c.navigate(url).catch(() => {}); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
