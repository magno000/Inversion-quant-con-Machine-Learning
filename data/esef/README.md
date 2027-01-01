# Mapa LEI y documentos ESEF locales

`lei-map.json` es un mapa público de ejemplo ticker → LEI. Los LEI incluidos tienen enlaces a su registro individual en GLEIF y corresponden a emisores que aparecen entre los componentes del EURO STOXX 50.

Los informes ESEF y los metadatos `*.meta.json` se descargan manualmente desde el OAM nacional competente y se guardan bajo el directorio del LEI. No se incluyen aquí: son documentos descargados y su distribución depende de las condiciones del OAM.

Formato de metadatos por informe:

```json
{ "publishedAt": "YYYY-MM-DD" }
```

La fecha debe ser la fecha de publicación efectiva declarada por el OAM, no la fecha de cierre del ejercicio. Consulta el procedimiento completo en la sección **Fundamentales point-in-time fuera de EE. UU.** del README raíz.
