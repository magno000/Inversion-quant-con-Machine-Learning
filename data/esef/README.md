# Mapa LEI y documentos ESEF locales

`lei-map.json` es un mapa público de ejemplo ticker → LEI. Los LEI incluidos tienen enlaces a su registro individual en GLEIF y corresponden a emisores que aparecen entre los componentes del EURO STOXX 50. Para otros constituyentes, el servidor intenta resolver el LEI mediante la API oficial de GLEIF usando el nombre legal del universo; solo acepta una coincidencia exacta, única, activa y emitida. Guarda el resultado en `data/cache/lei-map-cache.json`, fuera del repositorio. Si la razón social no produce una coincidencia única, no adivina ni reutiliza un LEI parecido.

La aplicación busca primero informes locales bajo el directorio del LEI y después consulta la API JSON:API pública y documentada de [filings.xbrl.org](https://filings.xbrl.org/docs/api), que indexa informes procedentes de OAM nacionales y publica artefactos xBRL-JSON. El índice no es un registro oficial y declara huecos de cobertura (entre ellos Alemania e Irlanda); cuando no existe informe, el sistema continúa con FMP si se ha configurado un plan con cobertura internacional.

Los informes ESEF locales y los metadatos `*.meta.json` pueden descargarse desde el OAM nacional competente y guardarse bajo el directorio del LEI. No se incluyen aquí: son documentos descargados y su distribución depende de las condiciones del OAM.

Formato de metadatos por informe:

```json
{ "publishedAt": "YYYY-MM-DD" }
```

La fecha debe ser la fecha de publicación efectiva declarada por el OAM, no la fecha de cierre del ejercicio. En la consulta automática se usa el campo `published` del índice cuando está disponible; si falta, se aplica un retardo conservador de 180 días y el dato queda marcado como estimado.

El parser xBRL-JSON conserva hechos consolidados sin dimensiones de segmento, normaliza el extremo final exclusivo de los periodos de duración y empareja PyG con balance por fecha de cierre. Calcula ROE, margen bruto, apalancamiento y crecimiento de ingresos cuando están presentes los conceptos necesarios. La prueba `server/test/fixtures/asml-2025-esef-facts.json` contiene una transcripción de cifras IFRS publicadas por ASML para contrastar ratios; no es el xBRL-JSON bruto. La prueba de extremo a extremo contra el índice se ejecuta localmente con `RUN_ESEF_LIVE_INTEGRATION=1 npx tsx --test server/test/dataSources.test.ts`. Consulta el procedimiento completo en la sección **Fundamentales point-in-time fuera de EE. UU.** del README raíz.
