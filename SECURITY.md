# Seguridad

- No subas nunca `.env`, claves API, tokens, bases de datos ni copias de datos
  personales al repositorio. El `.gitignore` ya excluye los patrones habituales,
  pero revisa siempre `git status` antes de confirmar cambios.
- Si despliegas la aplicación en una URL pública, define un `ADMIN_TOKEN`
  largo y aleatorio. Sin él, cualquier visitante podría modificar datos,
  lanzar backtests o consumir cuota de IA/búsqueda si están configuradas.
- Sirve la aplicación tras HTTPS (proxy inverso o plataforma con TLS) cuando
  uses `ADMIN_TOKEN`, para que el token no viaje en claro.
- Las claves de IA y búsqueda se leen solo en el servidor; no deben llevar el
  prefijo `VITE_` ni aparecer en el código del cliente.
- Si una clave se filtra, revócala en el proveedor y genera otra. Borrarla de
  un commit posterior no la elimina del historial público.

Para comunicar un problema de seguridad, abre un aviso privado de seguridad en
GitHub si está disponible en el repositorio, en lugar de publicar detalles en
un issue público.
