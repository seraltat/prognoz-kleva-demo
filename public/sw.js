// Service worker — УПРОЩЁННЫЙ (2026-10-30).
// Раньше был полноценный SW с кешированием HTML/JS/CSS — но это вызывало
// "This page couldn't load" после каждого деплоя: старый SW кешировал
// старые JS-chunks (с hash в имени), которых после обновления уже нет на сервере.
// Браузер показывал старый HTML из кеша → ссылался на несуществующий chunk → 404.
//
// Теперь: SW только удаляет все старые кеши при активации. Не кеширует ничего.
// Браузер всегда загружает свежую версию с сервера. PWA офлайн-режим не работает,
// но для онлайн-приложения это не критично.

const CACHE_PREFIX = "fish-bite-";

self.addEventListener("install", (event) => {
  // Skip waiting — активируем новый SW сразу
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      // Удаляем ВСЕ кеши с нашим префиксом — чистый старт
      return Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) || k.startsWith("fish-"))
          .map((k) => caches.delete(k))
      );
    }).then(() => self.clients.claim())
  );
});

// Не перехватываем fetch — браузер сам обрабатывает все запросы
// (всегда идёт в сеть, без кеша)
self.addEventListener("fetch", () => {
  // Пустой обработчик — не делаем ничего
});
