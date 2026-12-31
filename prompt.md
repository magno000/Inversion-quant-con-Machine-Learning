# Prompt para el proyecto de WhatsApp: subida al repositorio y fuentes de datos

Guardado a petición de Javier el 2026-12-31. Proyecto de WhatsApp relativo a la subida a su repositorio del proyecto, para evitar bloqueos.

---

Implementa la actualización de fuentes de datos usando únicamente APIs y registros públicos documentados, sin scraping ni endpoints no documentados:

1. Composición de índices (Russell 3000, Russell 2000 y Emergentes):
   - Diseña una cadena de proveedores con fallback por índice:
     a) Proveedor primario actual (iShares), manteniendo compatibilidad cuando responda.
     b) Fallback oficial para EE. UU. (Russell 3000 y Russell 2000) basado en presentaciones públicas SEC N-PORT (con cabecera User-Agent identificativa configurable por variable de entorno y caché local en disco).
     c) Fallback configurable por archivo local (CSV/XLSX) para Emergentes y cualquier índice sin respuesta remota.
   - Expón y muestra en la interfaz el nombre del proveedor activo, la fecha de corte del dato y el retardo estimado respecto a la fecha actual.

2. Ratios fundamentales fuera de EE. UU.:
   - Añade un adaptador para registros oficiales europeos ESEF/XBRL (mapeo por LEI y lectura de fecha real de publicación para respetar comportamiento point-in-time).
   - Añade un adaptador opcional para EODHD Fundamentals que solo se active si existe EODHD_API_KEY en el entorno local.
   - Cuando un dato carezca de fecha de publicación exacta, aplica un retardo conservador configurable anti-look-ahead y márcalo de forma explícita en la interfaz.

3. Configuración, documentación y pruebas:
   - Añade únicamente variables vacías en .env.example (EODHD_API_KEY= y SEC_USER_AGENT=). No leas, modifiques ni incluyas ningún archivo .env real.
   - Actualiza el README explicando las fuentes activas, el retardo de SEC N-PORT (~60 días), la configuración de ESEF/XBRL y el uso opcional de EODHD_API_KEY.
   - Incluye pruebas unitarias con datos simulados (sin llamadas de red reales) para el fallback, el filtro anti-look-ahead y los metadatos de interfaz.
   - No ejecutes git push; deja los cambios preparados en local y muéstrame el resumen de archivos modificados y el resultado de los tests.
