// Service worker simples - só guarda o "casco" do app (HTML/CSS/JS) para abrir
// offline. Os dados em si (Firestore) têm o próprio cache/fila offline do SDK,
// isso aqui não mexe nisso.
const CACHE = "appagro-shell-v1";
const SHELL = ["./index.html", "./escritorio.html", "./manifest.json", "./icon-192.png", "./icon-512.png"];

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
