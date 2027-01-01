# Fase 4 — entrenamiento de fondo

La interfaz usa el trabajo persistido de Random Forest. El endpoint de inicio devuelve un identificador de trabajo y no espera al backtest completo. La interfaz consulta el estado y muestra ejercicio, fase y años completados.

La cancelación es cooperativa: se comprueba entre ejercicios y bloques de evaluación. Un cálculo CART/optimización bayesiana que ya está en ejecución termina antes de reconocer la cancelación. El estado se persiste en SQLite; si el proceso se reinicia, el siguiente sondeo marca el trabajo como interrumpido en lugar de dejarlo indefinidamente como activo.

Los parámetros de entrenamiento están visibles en la interfaz y se guardan junto al estado del trabajo. El resultado final se conserva en `gradient_store`; si se solicitó guardar, también se crea el registro de backtest y el modelo en el laboratorio.
