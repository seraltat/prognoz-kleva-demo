"use client";

import { useEffect } from "react";

// PWARegister — раньше регистрировал service worker для офлайн-режима.
// Теперь: ПРИНУДИТЕЛЬНО удаляет все service workers при загрузке страницы.
// Причина: SW кешировал старые JS-chunks после деплоя Vercel → "This page couldn't load".
// Удаление SW решает проблему навсегда — браузер всегда загружает свежую версию.
// PWA офлайн-режим больше не работает, но это не критично для онлайн-приложения.
export function PWARegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;

    // Принудительно удаляем ВСЕ service workers
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        registration.unregister().then(() => {
          console.log("[PWA] Service worker удалён");
        }).catch(() => {});
      }
    }).catch(() => {});

    // Также очищаем все кеши с нашим префиксом
    if ("caches" in window) {
      caches.keys().then((keys) => {
        for (const key of keys) {
          if (key.startsWith("fish-bite") || key.startsWith("fish-")) {
            caches.delete(key);
          }
        }
      }).catch(() => {});
    }
  }, []);

  return null;
}
