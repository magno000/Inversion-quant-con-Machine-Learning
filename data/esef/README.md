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

## Validación de paquetes ESEF originales en CI

La integración `RUN_ESEF_PACKAGE_LIVE_INTEGRATION=1` descarga paquetes desde fuentes primarias y ejecuta el parser iXBRL. Los artefactos originales no se almacenan en el repositorio; las pruebas los descargan durante GitHub Actions.

Estado de la última ejecución verificada:

| Emisor | País | Ejercicio(s) extraídos | Estado |
|---|---|---:|---|
| DOF Group ASA | Noruega | 2024–2025 | Paquete ZIP original descargado y contrastado |
| CRH plc | Irlanda | 2020–2022 | Paquete ZIP original descargado y extraído |
| ASML Holding N.V. | Países Bajos | 2025 | Paquete XBRI original descargado del registro AFM y ratios IFRS contrastados |

Para DOF FY2025, el resultado ESEF fue ROE 22,85 %, pasivos/patrimonio 1,0298x y crecimiento de ingresos 35,09 %. Las cifras se contrastan con beneficio neto de USD 467 millones, patrimonio de USD 2.044 millones e ingresos de USD 1.871 millones frente a USD 1.385 millones en 2024. El margen bruto se deja sin valor porque no se encontró un hecho consolidado `GrossProfit` publicado; no se estima.

En CRH, los periodos se extraen correctamente, pero `publicationEstimated=true` indica que la fecha de publicación procede del retardo conservador configurado y no de un sello de depósito confirmado.

**Límite de cobertura:** la descarga y extracción de paquetes originales ya está demostrada en tres países. Esto no equivale a cobertura ESEF completa de Europa: siguen existiendo diferencias de disponibilidad, taxonomía y acceso entre los registros nacionales. La fixture IFRS de ASML se mantiene únicamente como prueba unitaria de referencia; la integración en vivo usa el paquete XBRI original del AFM.


## ASML: paquete ESEF original desde el registro AFM

La integración `RUN_ESEF_ASML_ORIGINAL_LIVE_INTEGRATION=1` resuelve la ficha del filing 2025 en el registro oficial AFM, extrae de esa ficha el enlace de descarga `.xbri`, conserva Referer/cookies y descarga el paquete binario original durante GitHub Actions. No depende del índice secundario `filings.xbrl.org`, del SEC, de un PDF ni de fixtures.

El lector valida la cabecera ZIP, localiza el XHTML Inline XBRL, comprueba el LEI `724500Y6DUVHQD6OXN27` y calcula los ratios IFRS consolidados. Si el informe no etiqueta directamente los pasivos, los deriva únicamente cuando están presentes activos y patrimonio consolidados para el mismo instante: `pasivos = activos - patrimonio`.

Resultados observados en el paquete original ASML FY2025: ROE 42,2287 %, margen bruto 51,8298 % y crecimiento de ingresos 15,5837 %. El apalancamiento se contrasta con pasivos derivados de activos menos patrimonio. La fecha de presentación usada es 25-02-2026, tomada del registro AFM.
