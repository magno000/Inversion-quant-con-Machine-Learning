# Divisa de mercado en históricos Stooq

El fallback de Stooq no publica metadatos de divisa en su CSV OHLC. Para evitar almacenar una divisa nula tras el fallback, el adaptador asigna la divisa por sufijo de mercado conocido (por ejemplo Londres GBP, Alemania/Francia/España EUR, Suiza CHF, Suecia SEK y Estados Unidos USD). La asignación solo se aplica a mercados explícitamente mapeados; no convierte precios ni sustituye una conversión FX. El modelo sigue trabajando con retornos en divisa local.
