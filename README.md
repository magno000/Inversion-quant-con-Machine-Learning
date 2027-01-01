# Inversión quant con Machine Learning e IA

Aplicación web de estudio e investigación cuantitativa que combina cuatro usos:

1. **Panel de seguimiento** de mercados, factores, sectores y activos macro/defensivos, con régimen proxy transparente, señales semanales auditables y gráficos.
2. **Macro Monitor** con datos reales de FRED, CBOE y GDPNow (Fed de Atlanta): régimen macro HMM, compuestos, asignación derivada y backtest de la regla.
3. **Global Gradiente ML** con los cuatro pilares de la metodología: EMF/KNN/clustering, Hierarchical Risk Parity, liquidez por probabilidad de mercado y Random Forest sobre acciones.
4. **Laboratorio quant** para guardar estrategias, ejecutar backtests semanales con costes y división fuera de muestra, llevar un diario de experimentos, registrar modelos de machine learning/IA, calcular riesgo/estrés/Kelly y seguir una bibliografía especializada.

> **Aviso importante:** esta herramienta es para estudio e investigación. No es asesoramiento financiero personalizado, no recomienda comprar ni vender ningún activo y no garantiza rentabilidades. La rentabilidad pasada, real o simulada, no garantiza resultados futuros.

## Funciones

### Panel de seguimiento

- Universo inicial de 30 ETF: índices, factores, sectores, metales, duración, crédito, liquidez, dólar, petróleo y volatilidad.
- Añadir y quitar tickers desde la interfaz.
- Histórico semanal de hasta seis años, precio y variación semanal con fecha de lectura.
- Régimen proxy calculado con reglas visibles: tendencia bursátil, crédito, volatilidad, dólar, tipos largos, materias primas y amplitud.
- Comparación de factores frente al S&P 500.
- Señales por instrumento: tendencia, medias de 10 y 40 semanas, momentum de 13/26/52 semanas, volatilidad, RSI semanal y distancia al máximo de 52 semanas.
- Actualización manual y automática configurable.
- Si una descarga falla, se conserva la última lectura guardada y el error queda visible; no se inventan cotizaciones.

### Macro Monitor

- Pestaña con datos reales y actuales de **FRED** (descarga pública CSV o API oficial si defines `FRED_API_KEY`), **CBOE** (VIX, VIX3M, VVIX y SKEW) y **GDPNow de la Fed de Atlanta** (vía FRED).
- Reconstrucción transparente de la metodología de la presentación *Macro Monitor*: la presentación no enumera sus 120 series ni los parámetros HMM, así que la feature usa 51 miembros en 5 compuestos (crecimiento, inflación, política, liquidez y riesgo) por sub-bloques, con z robustos (mediana/MAD) y HMM gaussiano de 4 estados en dos etapas, walk-forward. Cada serie se marca en la interfaz como **réplica fiel** o **reconstrucción proxy**.
- Disponibilidad point-in-time: cada serie guarda fecha de observación, fecha desde la que el dato estaba disponible (rezago de publicación) y fecha de descarga, para evitar look-ahead en el backtest.
- Determina y muestra el **régimen macro** actual con su probabilidad e histórico desde 2007, genera la **asignación de activos** derivada del régimen y permite ejecutar el **backtest mensual de la regla** con costes por rotación frente a SPY buy-and-hold y 60/40, guardable en el laboratorio.
- Se actualiza junto al panel en la rutina automática (`AUTO_REFRESH`); si una fuente falla, el error queda visible por serie y no se inventan datos.

### Global Gradiente ML

Pestaña con los cuatro pilares descritos por José Suárez-Lledó para Global Gradient, como **reconstrucción transparente** (el vídeo de referencia no publica los parámetros exactos ni el universo del fondo):

1. **Tendencia medio plazo por EMF**: Entorno Macro-Financiero mensual de 7 factores (los 5 compuestos del Macro Monitor más momentum de 6 meses de crecimiento e inflación), meses históricos similares por KNN/distancia euclídea con embargo anti-fugas de 12 meses, clustering k-means y selección de ETF por desempeño posterior en meses similares ponderado por cercanía. Defectos: 20 vecinos, 6 clusters, 6 activos, coste 10 pb.
2. **Hierarchical Risk Parity**: HRP clásico de López de Prado sobre los seleccionados (correlación mensual, distancia √(0,5·(1−ρ)), clustering jerárquico, cuasi-diagonalización y bisección recursiva de varianza inversa), ventana de 36 meses y límite de peso del 40 % por defecto, comparado con equiponderado e inversa de volatilidad (VaR, volatilidad, caída máxima).
3. **Liquidez por probabilidad de mercado**: regresión logística L2 mensual de P(retorno S&P 500 > 0) con 11 variables (7 EMF + tendencia/volatilidad del SPY), walk-forward con recalibración Platt; curva configurable con defecto 70 % invertido si P≤25 % y 95 % si P≥50 %, resto en BIL sobre la cartera HRP. Muestra calibración, AUC/Brier y si el peor mes del backtest cumple el objetivo de caída mensual ≤18-20 % (sin garantizarlo).
4. **Random Forest corto plazo sobre acciones**: universo de siete índices: S&P 500, Russell 3000, Nasdaq 100, EuroStoxx 50, STOXX Europe 600, Ibex 35 y mercados emergentes, deduplicado con pertenencia por índice. Wikipedia aporta S&P 500, Nasdaq 100 y los índices europeos; Russell 3000 usa iShares con SEC N-PORT y archivo local como fallback. Emergentes usa iShares/BlackRock (holdings EEM), SEC N-PORT como fallback y archivo local como último recurso. Precios mensuales Yahoo Finance/Stooq. Ratios point-in-time: SEC Company Facts para EE. UU.; ESEF/XBRL por LEI y EODHD opcional para mercados no estadounidenses. La carga es por lotes reanudables desde la interfaz. Random Forest propio (23 variables de mercado y ratios, historia mínima 6 años configurable) con optimización bayesiana GP-EI de hiperparámetros solo dentro de la ventana de entrenamiento, reentrenamiento anual walk-forward con purga, recalibración Platt, ranking top-50 por probabilidad de retorno positivo y backtest top-20 mensual con costes frente a SPY y 60/40, guardable en el laboratorio con ficha de modelo. El entrenamiento completo puede tardar varios minutos.

Limitaciones de la fase 4: la composición de los índices es la actual (**sesgo de supervivencia**), los retornos son en divisa local sin conversión y la cobertura depende de las fuentes disponibles. SEC N-PORT solo hace públicos los datos identificables del tercer mes del trimestre y el plazo regulatorio puede alcanzar 60 días tras el cierre; no equivale a una composición mensual en tiempo real. ESEF se ingiere desde informes XBRL locales descargados de los mecanismos oficiales de almacenamiento (OAM) y requiere un mapa ticker→LEI y metadatos de publicación. Si no se conoce la fecha exacta de publicación, se usa un retardo conservador. La interfaz muestra proveedor, fecha de corte y antigüedad cuando están disponibles.

### Laboratorio quant

- Estrategias guardadas con cinco reglas:
  - seguimiento de tendencia;
  - momentum relativo y absoluto;
  - reversión a la media con RSI;
  - volatilidad objetivo;
  - paridad de riesgo inversa a la volatilidad.
- Plantillas de estrategia editables.
- Backtest semanal con:
  - costes por rotación en puntos básicos;
  - asignación explícita a liquidez;
  - benchmark S&P 500 (SPY);
  - métricas de rentabilidad, CAGR, volatilidad, Sharpe, Sortino, Calmar, caída máxima y tasa de acierto;
  - división temporal 60 % en muestra / 40 % fuera de muestra;
  - curva de capital, drawdown, rotación y pesos finales.
- Diario de experimentos con checklist de validación: point-in-time, walk-forward, fuera de muestra, solapamiento, costes, pruebas múltiples, sobrecontrol y regímenes.
- Generador de hipótesis y crítica escéptica con IA opcional.
- Búsqueda web de fuentes de investigación opcional.
- Registro de modelos ML/IA: familia, objetivo, variables, validación, estado y notas.
- Calculadora de riesgo, escenarios de estrés guardados y tamaño de posición tipo Kelly.
- Bibliografía quant con estado de lectura y notas.

### Metodología y fuentes

La sección de metodología resume el enfoque asociado a José Suárez-Lledó y Global Gradient: reglas contra el sesgo psicológico, liquidez como decisión de asignación, backtest riguroso y lectura por regímenes macro. Incluye enlaces a tres vídeos y trata la presentación *Macro Monitor* como ejemplo histórico fechado el 22-09-2026, distinguiendo historia condicional de previsión.

Vídeo principal de metodología:

- <https://www.youtube.com/watch?v=faggqHUlN1U>
- <https://www.youtube.com/watch?v=lSu8Al2q2fA>
- <https://www.youtube.com/watch?v=JUll8whhKMM>

## Arquitectura

```text
Navegador
  └─ React + Vite + Tailwind CSS + Recharts
       └─ POST /api/actions/:accion
            └─ Express + TypeScript + Zod
                 ├─ SQLite (better-sqlite3 + Drizzle ORM)
                 ├─ Yahoo Finance: históricos semanales sin clave
                 ├─ FRED/CBOE/GDPNow: series macro del Macro Monitor y EMF
                 ├─ Wikipedia/iShares/SEC EDGAR: universo y ratios fase 4
                 ├─ IA compatible con OpenAI (opcional)
                 └─ Brave Search API (opcional)
```

- El frontend y la API se sirven desde el mismo proceso en producción.
- La persistencia es una base de datos SQLite local. Para una instancia personal o de equipo pequeño es suficiente; si necesitas varias réplicas, migra la capa `server/src/db.ts` y el esquema a PostgreSQL.
- Las claves nunca llegan al navegador: IA y búsqueda se llaman solo desde el servidor.
- La API valida entradas y salidas con Zod.

## Requisitos

- Node.js 22 o superior.
- npm 10 o superior.
- Opcional: Docker y Docker Compose.
- Opcional: clave de un proveedor de IA compatible con OpenAI.
- Opcional: clave de Brave Search API.
- Opcional: clave API gratuita de FRED para el Macro Monitor (sin ella se usan las descargas públicas CSV).

## Instalación local

```bash
git clone https://github.com/magno000/Inversion-quant-con-Machine-Learning.git
cd Inversion-quant-con-Machine-Learning
cp .env.example .env
npm ci
npm run dev
```

Abre:

- Aplicación en desarrollo: <http://localhost:5173>
- API: <http://localhost:3000/api/health>

En desarrollo, Vite sirve el frontend en el puerto 5173 y redirige `/api` al servidor Express del puerto 3000.

La primera vez, el servidor crea la base de datos y, si `AUTO_REFRESH=true`, descarga el panel inicial. También puedes pulsar **Actualizar datos** en la interfaz.

## Ejecución en producción sin Docker

```bash
cp .env.example .env
# Edita .env: define ADMIN_TOKEN si la URL será pública.
npm ci
npm run build
npm start
```

La aplicación quedará en <http://localhost:3000> salvo que cambies `PORT`.

Comandos disponibles:

| Comando | Uso |
|---|---|
| `npm run dev` | Frontend y servidor en modo desarrollo |
| `npm run build` | Compila frontend y servidor |
| `npm start` | Arranca la versión compilada |
| `npm run typecheck` | Comprueba tipos de cliente y servidor |
| `npm test` | Typecheck + build completo |

## Despliegue con Docker

```bash
cp .env.example .env
# Edita .env antes de exponerlo: ADMIN_TOKEN, claves opcionales, etc.
docker compose up --build -d
docker compose logs -f
```

Abre <http://localhost:3000>. Los datos se guardan en el volumen Docker `quant-data`, montado en `/app/data`, para que sobrevivan a recreaciones del contenedor.

Para detenerlo:

```bash
docker compose down
```

No uses `docker compose down -v` salvo que quieras borrar también la base de datos del volumen.

### Despliegue en una plataforma

Cualquier plataforma que ejecute Node 22 o un contenedor Docker sirve: un VPS, Render, Railway, Fly.io, Coolify, etc. Configura:

- comando de build: `npm ci && npm run build`;
- comando de arranque: `npm start`;
- variables de entorno según la tabla siguiente;
- un volumen persistente para `DATABASE_PATH` si quieres conservar estrategias, experimentos y cotizaciones entre despliegues;
- HTTPS delante de la aplicación si defines `ADMIN_TOKEN`.

Sin volumen persistente, la app seguirá funcionando, pero la base de datos SQLite puede perderse al redesplegar.

## Variables de entorno

Copia `.env.example` a `.env`. El fichero `.env` está excluido por `.gitignore` y no debe subirse a GitHub.

| Variable | Obligatoria | Valor por defecto | Descripción |
|---|---:|---|---|
| `PORT` | No | `3000` | Puerto HTTP del servidor |
| `HOST` | No | `0.0.0.0` | Interfaz de escucha |
| `DATABASE_PATH` | No | `./data/quant.db` | Ruta de la base de datos SQLite |
| `ADMIN_TOKEN` | Recomendada en público | vacío | Protege acciones de escritura, actualización, backtest, IA y búsqueda. La lectura sigue pública |
| `FINANCE_PROVIDER` | No | `yahoo` | `yahoo` o `stooq` para datos semanales sin clave; `none` desactiva descargas |
| `FINANCE_SYMBOL_MAP` | No | vacío | JSON ticker → símbolo del proveedor para mercados no estadounidenses |
| `FINANCE_CONCURRENCY` | No | `4` | Descargas simultáneas, entre 1 y 8 |
| `AUTO_REFRESH` | No | `true` | Actualización automática del panel |
| `AUTO_REFRESH_HOURS` | No | `24` | Antigüedad máxima antes de refrescar |
| `AI_BASE_URL` | Solo para IA | `https://api.openai.com/v1` | Base compatible con OpenAI |
| `AI_API_KEY` | Solo para IA | vacío | Clave del proveedor de IA |
| `AI_MODEL` | Solo para IA | vacío | Modelo a usar |
| `BRAVE_SEARCH_API_KEY` | Solo para búsqueda | vacío | Clave de Brave Search API |
| `FRED_API_KEY` | No | vacío | Clave API de FRED para el Macro Monitor; sin ella se usan descargas públicas CSV. Solo se usa en el servidor |
| `EXPENSIVE_RATE_LIMIT_PER_HOUR` | No | `60` | Límite por IP y acción cara |
| `SEC_USER_AGENT` | Para SEC EDGAR/N-PORT | vacío | Identificación de la aplicación y correo de contacto exigidos por la SEC |
| `FUNDAMENTALS_UNKNOWN_PUBLICATION_LAG_DAYS` | Retardo conservador anti-look-ahead | `120` | Días desde el cierre del periodo cuando no hay fecha exacta de publicación |
| `ESEF_USER_AGENT` | Recomendable | `InversionQuant/1.0` | Identifica la aplicación ante el índice público filings.xbrl.org; añade un correo de contacto |
| `FMP_API_KEY` | Opcional | vacío | Activa el fallback comercial global Financial Modeling Prep; el plan debe incluir estados financieros de mercados internacionales |
| `FMP_SYMBOL_MAP` | Opcional | `{}` | JSON ticker → símbolo FMP cuando el proveedor usa otra nomenclatura |
| `FMP_UNKNOWN_PUBLICATION_LAG_DAYS` | No | `180` | Retardo mínimo aplicado a estados internacionales cuando FMP no aporta fecha de aceptación fiable |
| `EODHD_API_KEY` | Opcional | vacío | Fallback terciario heredado; no se consulta si está vacía |

### Datos financieros

Por defecto se usa el endpoint de gráficos de Yahoo Finance, sin clave, con cierres semanales ajustados cuando el proveedor los ofrece. Es un endpoint público pero no una API oficial con SLA: puede limitar peticiones o cambiar sin aviso. La aplicación guarda el histórico en SQLite y conserva la última lectura si una actualización falla.

Para ETF cotizados fuera de EE. UU., usa el símbolo exacto de Yahoo Finance o define un mapa:

```dotenv
FINANCE_SYMBOL_MAP={"CSPX":"CSPX.L","XEON":"XEON.DE"}
```

También existe un adaptador CSV de Stooq (`FINANCE_PROVIDER=stooq`), pero en el momento de preparar este repositorio Stooq respondía 403 a las descargas automatizadas desde algunos entornos, por lo que no es el proveedor por defecto.

Comprueba siempre que el símbolo corresponde al instrumento y mercado que quieres seguir. Los precios pueden tener retardos, ajustes o huecos según el instrumento; la interfaz muestra la fecha de la última lectura. Respeta las condiciones de uso del proveedor que elijas, especialmente si despliegas en público o con fines comerciales.

### Macro Monitor y FRED

Sin configuración, el Macro Monitor descarga las series de FRED mediante su CSV público, los índices de volatilidad de CBOE y GDPNow. Si defines tu clave gratuita de FRED, el servidor usa la API oficial de FRED (con caída automática al CSV público si la clave falla):

```dotenv
FRED_API_KEY=tu_clave_fred
```

La clave vive solo en `.env` en el servidor: nunca llega al navegador ni debe subirse al repositorio. Consíguela en <https://fred.stlouisfed.org/docs/api/api_key.html>.

### IA opcional

La generación de hipótesis y la crítica de experimentos usan un endpoint compatible con OpenAI:

```dotenv
AI_BASE_URL=https://api.openai.com/v1
AI_API_KEY=tu_clave
AI_MODEL=tu_modelo
```

También puedes apuntar `AI_BASE_URL` a otro proveedor compatible o a un servidor local compatible, siempre que acepte `POST /chat/completions`, autenticación Bearer y `response_format: {"type":"json_object"}`.

Sin `AI_API_KEY` o sin `AI_MODEL`, esas dos funciones muestran un mensaje de configuración pendiente. El resto de la aplicación sigue funcionando.

### Búsqueda web opcional

```dotenv
BRAVE_SEARCH_API_KEY=tu_clave
```

Sin esta clave, la búsqueda de fuentes muestra un mensaje claro y no devuelve resultados inventados.

## Seguridad

Lee también [`SECURITY.md`](SECURITY.md).

- No subas `.env`, claves, tokens, bases de datos ni datos personales.
- En un despliegue público define `ADMIN_TOKEN`. Genera uno, por ejemplo, con:

  ```bash
  openssl rand -hex 32
  ```

  Cuando la interfaz intente una acción protegida, pedirá el token y lo guardará en el `localStorage` de ese navegador.
- Usa HTTPS si el token o las claves viajan por red.
- La lectura del estado es pública por diseño. Si tus estrategias o notas son privadas, no expongas la instancia sin una capa adicional de autenticación en el proxy o plataforma.
- Revisa `git status` antes de cada commit. Si una clave llega a un repositorio público, revócala: borrarla después no basta.

## Estructura del repositorio

```text
.
├── client/
│   ├── index.html
│   └── src/
│       ├── App.tsx          # Navegación principal
│       ├── Panel.tsx        # Panel de seguimiento
│       ├── Macro.tsx        # Pestaña Macro Monitor
│       ├── Gradient.tsx     # Pestaña Global Gradiente ML (fases 1-4)
│       ├── Lab.tsx          # Laboratorio quant
│       ├── Methodology.tsx  # Metodología y fuentes
│       ├── api.ts           # Cliente HTTP y tipos
│       └── lib.ts           # Señales, régimen proxy y formato
├── server/
│   └── src/
│       ├── index.ts         # Express, API, estáticos y auto-refresh
│       ├── actions.ts       # Casos de uso y motor de backtest
│       ├── providers.ts     # Yahoo/Stooq, IA compatible con OpenAI y Brave
│       ├── macro.ts         # Macro Monitor: FRED/CBOE/GDPNow, HMM, asignación y backtest
│       ├── gradient.ts      # Fases 1-3: EMF/KNN/k-means, HRP y liquidez
│       ├── universe.ts      # Fase 4: constituyentes, precios y ratios SEC por lotes
│       ├── forest.ts        # Fase 4: Random Forest + optimización bayesiana GP-EI
│       ├── runtime.ts       # Contexto, validación y estado de refresco
│       ├── db.ts            # SQLite y migración inicial
│       ├── schema.ts        # Esquema Drizzle
│       └── env.ts           # Carga local de .env
├── drizzle/                 # SQL de referencia del esquema
├── public/icon.svg
├── docs/github-actions-ci.yml  # Plantilla opcional de CI
├── .env.example
├── Dockerfile
├── docker-compose.yml
├── SECURITY.md
└── README.md
```

## Limitaciones conocidas

- Los datos son semanales y proceden de un proveedor público; no es un feed en tiempo real ni apto para ejecutar órdenes.
- El régimen del panel es un **proxy transparente** basado en ETF. El Macro Monitor sí implementa compuestos macro y HMM con datos reales, pero es una **reconstrucción** de la presentación (que no publica sus 120 series ni parámetros), no una réplica exacta; la interfaz marca réplica frente a proxy serie a serie.
- Los rezagos de publicación del Macro Monitor son aproximaciones por serie, no el calendario oficial vintage de ALFRED; los datos macro revisados pueden diferir del valor conocido en su momento.
- El backtest usa cierres semanales, costes simplificados por rotación y una división temporal fija. No modela horquillas variables, impacto de mercado, impuestos, dividendos con precisión fiscal, sesgo de supervivencia completo ni restricciones reales de contratación.
- La división fuera de muestra deja de ser “fuera de muestra” si se usa repetidamente para elegir parámetros. Registra las pruebas en el diario de experimentos.
- SQLite está pensado para una sola instancia. Para alta concurrencia o varias réplicas, migra a PostgreSQL.
- Global Gradiente ML es una reconstrucción: ni el EMF de 7 factores, ni la curva de liquidez, ni el universo de acciones reproducen parámetros internos del fondo, que no constan. Los modelos pueden apenas discriminar (la interfaz muestra AUC/Brier fuera de muestra tal cual) y el backtest de acciones está favorecido por el sesgo de supervivencia.
- La IA puede equivocarse o proponer hipótesis débiles. Su salida es material de investigación para revisar, no una recomendación.
- Los vídeos enlazados son de terceros y se reproducen mediante YouTube; si el navegador o la red bloquean el reproductor, usa los enlaces directos.

## Desarrollo

```bash
npm ci
npm run dev
npm run typecheck
npm run build
```

La plantilla `docs/github-actions-ci.yml` puede copiarse a `.github/workflows/ci.yml` en GitHub para activar la integración continua.

Antes de enviar cambios:

1. No incluyas `.env`, bases de datos ni claves.
2. Ejecuta `npm test`.
3. Si cambias el esquema, actualiza `server/src/schema.ts`, `server/src/db.ts` y el SQL de `drizzle/` de forma coherente.
4. Si añades un proveedor externo, debe fallar con un mensaje claro cuando falte configuración y nunca inventar datos.

## Licencia

MIT. Consulta [`LICENSE`](LICENSE).

### Composición de índices: iShares, SEC N-PORT y archivos locales

La cadena de proveedores se ejecuta por índice:

- **Russell 3000:** iShares (primario) → SEC EDGAR Form N-PORT → archivo local.
- **Emergentes:** workbook de holdings BlackRock/iShares del ETF EEM (primario) → SEC EDGAR Form N-PORT (iShares, Inc.) → CSV iShares → archivo local. **Desviación consciente frente a `prompt.md`:** el workbook EEM es un documento descargable desde BlackRock, pero el endpoint que actualmente lo entrega no está documentado como API pública. Se mantiene por cobertura operativa, sin afirmar conformidad literal con el requisito de usar solo APIs/registros públicos documentados. Alternativa reproducible: `data/index-constituents/emerging-markets.csv` o `.xlsx`.
- Los demás índices mantienen su fuente actual. No se inventan constituyentes cuando una fuente falla. Al refrescar el universo, se elimina la pertenencia histórica a Russell 2000 y se retiran los registros que solo pertenecían a ese índice.

**Limitación operativa SEC (HTTP 403):** EDGAR puede responder 403 aunque el código y el User-Agent sean correctos, por controles anti-automatización, exceso de peticiones o bloqueos temporales de IP. El error se registra como fallo del proveedor, nunca como descarga correcta con cero componentes. Cada uno de los siete índices mantiene una caché persistente en `data/cache/index-<indice>.json`: solo se guarda una composición que supera el mínimo de cobertura. Si una descarga posterior falla (incluido SEC 403), se usa la última caché válida y la interfaz muestra proveedor original, fecha de corte/publicación, antigüedad y error que activó el fallback. La caché se escribe de forma atómica y sobrevive a reinicios si `data/` está en almacenamiento persistente. Si no existe caché válida, se intenta el CSV/XLSX local configurado; si tampoco existe o no supera el mínimo, el índice queda expresamente como **Sin datos**, no como universo válido vacío. Para Russell 3000, coloca `russell-3000.csv` o `russell-3000.xlsx` en `data/index-constituents/` si SEC e iShares no están disponibles. Comprueba que `SEC_USER_AGENT` identifica una aplicación y un contacto válidos, evita ejecuciones concurrentes y respeta el máximo publicado por la SEC. Un 403 no se corrige aumentando la concurrencia. Consulta la [FAQ oficial de SEC](https://www.sec.gov/about/webmaster-frequently-asked-questions) y su [aviso de control de tasa](https://www.sec.gov/filergroup/announcements-old/new-rate-control-limits).

Para el fallback SEC, configura un User-Agent identificable, por ejemplo:

```dotenv
SEC_USER_AGENT=InversionQuant/1.0 contacto@tudominio.com
```

El fallback SEC consulta los filings públicos NPORT-P de iShares Trust (CIK 0001100663) para Russell 3000 y de iShares, Inc. (CIK 0000930667) para Emergentes, identifica la serie del ETF y almacena una caché JSON en `data/cache/`. Para cada filing se comprueba la serie y se descarga `primary_doc.xml`, el documento estructurado de SEC. El resultado solo se acepta si permite extraer al menos 2.000 tickers explícitos para Russell 3000 o 450 para Emergentes. En Emergentes, la fuente prioritaria operativa es el workbook de holdings EEM publicado por BlackRock/iShares; su fecha de corte se muestra como tal y no se confunde con una fecha de presentación. SEC N-PORT solo se etiqueta como proveedor cuando realmente se usa el filing regulatorio; en ese caso se muestran por separado el periodo de referencia y la fecha de presentación. La SEC publica los datos identificables del tercer mes de cada trimestre y el retraso regulatorio puede llegar a unos 60 días tras el cierre del trimestre. Consulta <https://www.sec.gov/data-research/sec-markets-data/form-n-port-data-sets>.

Para el fallback manual, crea `data/index-constituents/` y coloca uno de estos ficheros:

- `sp-500.csv` o `sp-500.xlsx`
- `russell-3000.csv` o `russell-3000.xlsx`
- `nasdaq-100.csv` o `nasdaq-100.xlsx`
- `eurostoxx-50.csv` o `eurostoxx-50.xlsx`
- `stoxx-europe-600.csv` o `stoxx-europe-600.xlsx`
- `ibex-35.csv` o `ibex-35.xlsx`
- `emerging-markets.csv` o `emerging-markets.xlsx`

La primera hoja/tabla debe incluir una columna `Ticker` o `Symbol`; `Name` y `Sector` son opcionales. Una columna `As_of`, `As of`, `Cutoff_date` o `Date` permite declarar la fecha de corte. El fichero no se sube al repositorio.

### Fundamentales point-in-time fuera de EE. UU.

**Cadena de fundamentales no estadounidenses:** (1) ESEF local verificado, (2) índice público documentado de [filings.xbrl.org](https://filings.xbrl.org/docs/api) y sus informes xBRL-JSON, (3) Financial Modeling Prep (FMP) si se configura una clave con cobertura internacional, y (4) EODHD como fallback terciario heredado. No se inventan ratios: cada proveedor debe devolver estados utilizables; los fallos se acumulan y se exponen como errores.

ESEF es XHTML con Inline XBRL en los estados consolidados IFRS. La implementación consume la API JSON:API documentada de filings.xbrl.org para localizar informes por LEI y descarga el artefacto xBRL-JSON asociado; el parser conserva solo hechos consolidados sin dimensiones de segmento, usa periodos anuales y relaciona PyG con balance por fecha de cierre. El campo `published` del índice se usa como fecha de disponibilidad cuando existe. Si la fuente no lo proporciona, se aplica un retardo conservador de 180 días y se marca `publicationEstimated=true`.

**Alcance y cautela ESEF:** filings.xbrl.org es un índice técnico de informes obtenidos de los OAM, no el registro oficial ni una autoridad supervisora. Su API es pública y documentada, pero el propio proyecto declara huecos de cobertura, incluidos Alemania e Irlanda, y advierte que no valida todas las reglas nacionales del manual ESEF. Por eso se mantiene el fallback FMP para emisores no cubiertos por el índice. La lista de OAM oficiales y la normativa técnica siguen siendo las de [ESMA · Electronic Reporting](https://www.esma.europa.eu/issuer-disclosure/electronic-reporting) y el [ESEF Reporting Manual](https://www.esma.europa.eu/sites/default/files/library/esma32-60-254_esef_reporting_manual.pdf).

**Fallback FMP:** FMP documenta endpoints de Income Statement y Balance Sheet en `/stable/` y declara que los endpoints de estados financieros están disponibles mundialmente. La cobertura real depende del plan: Basic/Starter no sirven para cobertura continental europea; Premium declara cobertura US/UK/Canada; **Ultimate es el plan que declara Global Coverage**. Para este universo de índices europeos, configura `FMP_API_KEY` con un plan Ultimate y comprueba la cobertura de cada símbolo antes de producción. Para discrepancias de nomenclatura define `FMP_SYMBOL_MAP`, por ejemplo `{"ASML.AS":"ASML","SAP.DE":"SAP"}`, solo después de comprobar en el buscador de símbolos de FMP el mercado que corresponde. FMP indica que el campo `filingDate` para símbolos internacionales puede estar mapeado a la fecha del informe, por lo que la aplicación **no lo usa** como fecha real de publicación: solo acepta `acceptedDate` posterior al cierre y, si falta, aplica al menos 180 días. El origen y el carácter estimado de la fecha quedan registrados.

**Validación de informes reales:** se incorpora un fixture de referencia con cifras IFRS del informe anual ESEF 2025 de ASML (fuente del emisor), contrastadas con el informe publicado y su fecha de depósito en AFM. La prueba reconstruye ROE, margen bruto, apalancamiento y crecimiento y comprueba los resultados contra esas cifras. El fixture es una transcripción de hechos publicados para validar cálculos y periodos; no se presenta como el archivo xBRL-JSON original. GitHub Actions valida en vivo la resolución de LEI con GLEIF. Existe además una integración de extremo a extremo contra filings.xbrl.org, activable con `RUN_ESEF_LIVE_INTEGRATION=1`; no se activa en CI por un fallo de conectividad `fetch failed` del runner al dominio del índice. Por tanto, la extracción automática desde ese endpoint sigue pendiente de una ejecución real satisfactoria desde el entorno de despliegue.

El mapa de ejemplo contiene tres emisores del EURO STOXX 50 cuyos LEI enlazan al registro oficial de GLEIF:
- `ASML.AS` → `724500Y6DUVHQD6OXN27` ([registro GLEIF](https://search.gleif.org/#/record/724500Y6DUVHQD6OXN27)).
- `SAP.DE` → `529900D6BF99LW9R2E68` ([registro GLEIF](https://search.gleif.org/#/record/529900D6BF99LW9R2E68)).
- `SIE.DE` → `W38RGI023J3WT1HWRP32` ([registro GLEIF](https://search.gleif.org/#/record/W38RGI023J3WT1HWRP32)).

Los nombres de las entidades y su pertenencia al índice se contrastan con [STOXX · componentes EURO STOXX 50](https://stoxx.com/index/sx5e/?components=true). El mapa versionado contiene ejemplos verificados, pero no pretende ser una lista completa. Para los demás tickers, la aplicación toma la razón social del universo y consulta la [API oficial GLEIF](https://www.gleif.org/en/lei-data/gleif-api/), buscando por nombre legal y aceptando únicamente una coincidencia exacta, única, con entidad ACTIVE y registro ISSUED. La resolución se guarda en `data/cache/lei-map-cache.json`. Si no hay coincidencia exacta, no se inventa el LEI: ESEF se marca sin cobertura para ese emisor y se continúa con FMP si está configurado.

**Procedimiento manual de descarga ESEF desde un OAM**
1. Identifica el país del emisor y su autoridad competente. Abre el directorio OAM de ESMA enlazado arriba y entra en el mecanismo nacional correspondiente (por ejemplo, CNMV para España, AMF para Francia, BaFin para Alemania o AFM para Países Bajos).
2. Busca la denominación legal del emisor, no solo el ticker. Filtra por *Annual Financial Report* / *Annual report* y por ejercicio. Comprueba que el documento corresponde al emisor/LEI correcto.
3. Descarga el informe anual en formato ESEF. Cuando el OAM ofrece un paquete ZIP, conserva el paquete original y extrae el XHTML principal junto con los ficheros de taxonomía y extensiones asociados. No conviertas el XHTML a PDF ni elimines las etiquetas `ix:`.
4. Copia el XHTML/XML principal a `data/esef/<LEI>/<nombre-informe>.xhtml`. Para cada informe crea un fichero contiguo `<nombre-informe>.xhtml.meta.json` con la fecha de publicación efectiva indicada por el OAM, por ejemplo `{"publishedAt":"2025-02-20"}`. No uses la fecha de cierre contable como fecha de publicación.
5. Comprueba que el LEI existe en `data/esef/lei-map.json` y que el ticker coincide con el símbolo normalizado del universo. Ejecuta `npm test` y después carga el lote de fundamentales desde la interfaz.
6. Si el OAM no permite descargar un ESEF legible o no informa una fecha de publicación verificable, no inventes la fecha: deja el informe fuera o usa el retardo conservador configurado. La automatización no recorre indiscriminadamente portales OAM: utiliza adaptadores de descarga específicos y validados cuando existe un endpoint oficial accesible; el resto requiere incorporación explícita de un adaptador o archivo local.

Estructura mínima:
```text
data/esef/
├── lei-map.json                 # se versiona: mapa ticker → LEI
└── <LEI>/
    ├── annual-report.xhtml      # no se versiona: informe oficial descargado
    └── annual-report.xhtml.meta.json  # no se versiona: {"publishedAt":"YYYY-MM-DD"}
```
El mapa y esta guía se versionan; los informes, metadatos descargados y otros ficheros privados permanecen locales.

EODHD queda como último fallback opcional para instalaciones que ya dispongan de Fundamentals Data Feed. La clave permanece en el servidor y no se versiona. FMP es el fallback comercial recomendado para cobertura internacional cuando ESEF no tenga un informe utilizable. Para comprobar FMP localmente, copia `.env.example` a `.env`, configura `FMP_API_KEY` y ejecuta `npm test`; la prueba unitaria simula los endpoints oficiales y verifica que no se usa `filingDate` internacional como fecha de publicación. Para una prueba real, ejecuta `FMP_API_KEY=...` en el entorno local y llama a `loadFmpFundamentals` con un ticker europeo que tu plan cubra. No incluyas claves en logs, commits ni issues. Para cualquier fuente sin fecha exacta de publicación se aplica un retardo conservador de 120 días desde el cierre del periodo por defecto; se puede ajustar con `FUNDAMENTALS_UNKNOWN_PUBLICATION_LAG_DAYS` en el entorno del servidor. Los registros marcan si la fecha es estimada. El motor de Random Forest filtra los fundamentales por la fecha de disponibilidad, no por el cierre contable.

Los informes ESEF, metadatos de publicación, cachés y ficheros locales de constituyentes no se versionan. La única excepción bajo `data/esef/` es el mapa público `lei-map.json` y su guía. La caché se conserva entre reinicios si el directorio `data/` reside en un volumen persistente.

### Fundamentales europeos: ESEF, SEC Inline XBRL y proveedores comerciales

- La ruta primaria ESEF admite informes locales y el índice JSON:API de `filings.xbrl.org`. Ese índice no es un registro completo de la UE.
- Para usar paquetes originales descargables de emisores/OAM, configura `ESEF_REPORT_PACKAGE_URLS_JSON` como objeto JSON indexado por LEI; cada valor contiene `url` (HTTPS al ZIP oficial) y, opcionalmente, `publishedAt` (YYYY-MM-DD). El ZIP se inspecciona, se identifica el XHTML Inline XBRL, se valida el LEI y se extraen hechos anuales de duración y hechos instantáneos de balance.
- Cuando ESEF no está disponible, se consulta SEC Inline XBRL para emisores europeos con filing anual estadounidense y CIK verificado. Actualmente hay mapeos para ASML (Países Bajos), SAP (Alemania) y CRH (Irlanda). Esta fuente proporciona estados financieros reales, pero **no se etiqueta ni se considera un informe ESEF**.
- El parser iXBRL separa contextos anuales de 300–400 días de contextos instantáneos, descarta contextos dimensionales y valida la identidad de entidad (LEI en ESEF; CIK en SEC). Las pruebas comparan ASML FY2025 con cifras US GAAP del filing SEC y extraen datos reales de SAP y CRH.
- FMP Basic no tiene acceso al endpoint de estados financieros (HTTP 402). EODHD devuelve HTTP 403 para la clave actual, lo que indica que Fundamentals Data Feed no está habilitado. Ninguno se presenta como proveedor operativo hasta que la integración real devuelva estados y ratios.
- La descarga directa de paquetes ESEF originales depende de la accesibilidad de cada OAM/emisor desde el entorno de ejecución. Si el origen devuelve HTTP 403, el sistema conserva el error y continúa con el siguiente proveedor; no transforma ese fallo en una validación correcta.



## Fase 4: política de proveedores, scraping y cobertura

- **Precios:** Yahoo Finance Chart API es el proveedor primario. Si falla, el adaptador descarga el CSV mensual público de Stooq y transforma los sufijos de mercado conocidos (por ejemplo `.L`/ `-L` → `.uk`, `.DE` → `.de`, `.PA` → `.fr`, `.MC` → `.es`). Un ticker con sufijo desconocido no se consulta como `.us`. El CSV se valida por cabecera OHLC, fechas, cierres positivos y al menos 24 observaciones mensuales. La disponibilidad de Stooq no es universal ni garantiza cobertura para todos los mercados o símbolos.
- **Reintentos:** los fallos de precios y fundamentales se guardan en `gradient_store`, con contador, último error y siguiente intento. Backoff exponencial desde 15 minutos hasta 7 días. Un lote solo procesa errores cuyo siguiente intento ya vence; esto evita repetir en bucle las mismas peticiones y permite reanudar tras reinicios.
- **Fundamentales:** la ruta internacional prioriza ESEF/XBRL y paquetes originales XHTML/iXBRL descargados de emisores/OAM, valida LEI y extrae hechos consolidados. SEC Inline XBRL es fallback únicamente para emisores extranjeros que publiquen un filing SEC; sus datos conservan la etiqueta SEC y no se confunden con ESEF. FMP/EODHD solo son fallback si la clave y el plan tienen permiso real. Respuestas sin ratios no se marcan como éxito.
- **Control de sesgo:** el entrenamiento Random Forest exige por defecto al menos 50% de cobertura total y 20% en cada uno de los siete índices. Se puede ajustar mediante `FOREST_MIN_TOTAL_COVERAGE_PCT` y `FOREST_MIN_INDEX_COVERAGE_PCT`. Si un índice queda por debajo, el modelo no se entrena: la UI debe completar precios antes de producir un ranking sesgado hacia EE. UU.
- **Scraping/descarga:** para precios, Stooq CSV es una fuente pública alternativa; para fundamentales, se descargan paquetes originales de OAM/AFM y se parsea Inline XBRL. No se hace scraping indiscriminado de páginas HTML de cotización ni se aceptan números extraídos sin validar emisor, periodo y formato. Los portales OAM pueden bloquear automatización o cambiar sus páginas; esos fallos quedan registrados y no se presentan como cobertura.
- **Limitaciones no eliminadas:** no existe una fuente gratuita que garantice históricos mensuales completos para las 4.263 acciones, ni paquetes ESEF automáticos para todos los emisores europeos. La solución mejora fallback, backoff y transparencia; no convierte los límites de los proveedores en cobertura garantizada.


### Entrenamiento Random Forest como trabajo de fondo

La interfaz de fase 4 utiliza `startForestJob`, `getForestJob` y `cancelForestJob`. El estado y el resultado del trabajo se guardan en `gradient_store`; la UI consulta el progreso y permite solicitar cancelación cooperativa. El motor cede el event loop entre ejercicios y bloques de evaluación, y comprueba la cancelación en esos puntos. Una optimización bayesiana CART que ya está ejecutándose no se interrumpe a mitad de cálculo; la cancelación se aplica al alcanzar el siguiente punto de control. Si el proceso del servidor se reinicia, el trabajo se marca como interrumpido y debe iniciarse de nuevo. Los parámetros (años mínimos, tamaño top-N, costes, años de backtest y pruebas BO) se exponen en la interfaz y se guardan con el trabajo.
