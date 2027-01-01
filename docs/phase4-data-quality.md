# Fase 4 — política operativa de calidad de datos

Este documento acompaña la implementación de la política de proveedores y reintentos.

## Precios

1. Yahoo Finance Chart API es el proveedor primario de precios mensuales.
2. Si falla, Stooq se consulta mediante su descarga CSV pública solo cuando existe un mapeo explícito de mercado.
3. Los símbolos internacionales no se degradan a tickers estadounidenses.
4. Se valida la cabecera OHLC, el formato de fecha, los cierres positivos y un mínimo de 24 meses.
5. Cada fallo se persiste en `gradient_store` y se reintenta con backoff exponencial (15 minutos a 7 días).

## Fundamentales

1. EE. UU.: SEC Company Facts, con datos point-in-time.
2. Emisores europeos: ESEF/OAM, paquetes XHTML/iXBRL originales y, si existe un filing anual estadounidense, SEC Inline XBRL como fuente distinta.
3. FMP y EODHD solo son opciones cuando la cuenta tiene acceso al producto de fundamentales.
4. Una respuesta vacía no se registra como éxito. Se guarda el error por ticker y su siguiente intento.

## Gate de entrenamiento

Por defecto, Random Forest requiere un mínimo del 50 % de cobertura total y del 20 % en cada índice activo. Se puede ajustar mediante:

- `FOREST_MIN_TOTAL_COVERAGE_PCT`
- `FOREST_MIN_INDEX_COVERAGE_PCT`

El gate no rellena huecos: bloquea el entrenamiento cuando la muestra disponible no representa suficientemente los mercados seleccionados.

## Límites conocidos

Stooq no garantiza cobertura para todos los valores o países. Los registros nacionales ESEF tampoco ofrecen un endpoint homogéneo ni una cobertura automatizable universal. Cuando una fuente falla o carece de hechos etiquetados, el dato queda ausente y el fallo es visible; no se sustituyen cifras ni se confunde SEC con ESEF.
