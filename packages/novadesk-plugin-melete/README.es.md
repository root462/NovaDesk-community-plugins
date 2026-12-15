# Melete for NovaDesk

[简体中文](README.zh-CN.md) · [English](README.md) · Español · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Русский](README.ru.md) · [Português](README.pt.md)

Revisa cómo trabajas con la IA. Tras la instalación, abre Melete Debrief en la barra lateral de NovaDesk.

La interfaz y el registro de cambios de la aplicación están disponibles en nueve idiomas, incluido el coreano (한국어).

**En el chat de tu agente de IA, escribe**

```text
Ayúdame a instalar novadesk-plugin-melete desde npm para NovaDesk.
```

**Cuatro versiones**

[Melete Skill](https://github.com/yancanny/melete-skill) · [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) · [Melete for NovaDesk](https://github.com/yancanny/novadesk-plugin-melete) · [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete)

Las cuatro versiones comparten un marco de cuatro espejos: cómo usas la IA, cómo actuó, la interacción social y la autoobservación.

### Ejemplo ficticio

![Ejemplo ficticio · Melete](docs/demo/es.png)

- **Quería cancelar una reunión y acabé ensayando cinco conversaciones.**
- **Dejé una prueba A/B toda la noche. Ambos grupos tenían la misma configuración.**
- **Convierte tu método en una Skill** · **Pídele a la IA que te ponga a prueba**

## Instalación y uso

Instala desde npm:

```sh
novadesk plugin add novadesk-plugin-melete
```

También puedes instalar una copia de desarrollo local con `novadesk plugin add /ruta/a/novadesk-plugin-melete`.

Abre **Melete Debrief** en la barra lateral de NovaDesk, elige uno o ambos agentes y un periodo, escribe una intención si quieres e inicia la revisión. Puedes salir de la página y volver mientras se ejecuta. Detener afecta únicamente a la revisión actual.

Debes tener instalados NovaDesk y el agente elegido. DSH usa la configuración de modelo de su perfil headless; Codex usa su configuración predeterminada. Melete no las modifica ni necesita una clave API propia. Si la autenticación o la cuota no están disponibles, restablece primero el uso normal del agente.

Se requiere Node.js 24 o posterior; el proceso de complementos de NovaDesk utiliza Bun. Probado en macOS con NovaDesk 0.1.3812 y 0.1.3838 y Codex CLI 0.167.0-alpha.3.2. No se han verificado otras plataformas, NovaDesk remoto ni el acceso desde móviles.

## Datos y tratamiento por el modelo

- Su servicio de interfaz solo escucha en `127.0.0.1` (puerto predeterminado 3497) y no requiere cuenta externa; los datos se guardan en `~/.melete/novadesk/`.
- Las revisiones consumen la cuota del modelo del agente elegido. El agente envía los fragmentos pertinentes al modelo que tenga configurado; el proveedor y la participación de NovaDesk dependen de esa configuración. La inferencia no es necesariamente sin conexión.
- Cada agente elegido consulta solo su propio historial dentro del periodo solicitado. El agente de revisión no recibe herramientas de terminal, escritura de archivos, navegación web ni delegación; las instrucciones del historial se tratan como material.
- Se incluyen como máximo 24 sesiones recientes y 6.000 caracteres por mensaje. Se omiten archivos de más de 64 MiB y la revisión se detiene tras ocho minutos. El agente decide qué páginas leer. El resultado indica la cobertura, las omisiones y los recortes; no se garantiza cobertura completa.
- DSH lee registros JSONL o zstd de versiones 0/4; Codex lee los registros JSONL accesibles en `sessions` y `archived_sessions`. No se lee historial cifrado ni exclusivo de la nube. Los registros no compatibles se omiten y se indican.
- Las citas deben coincidir con registros realmente leídos. Se excluyen observaciones no verificadas. La explicación que da un agente sobre sí mismo es una lectura posible.

## Guardar, exportar y borrar

Los ajustes, las revisiones, el estado de las tareas, los archivos de ejecución y las exportaciones solicitadas se guardan en `~/.melete/novadesk/`, separados de Melete para DSH; normalmente solo el usuario actual puede leerlos.

Desde la página de revisión puedes exportar tarjetas completas a HTML sin conexión o una imagen. Las exportaciones omiten identificadores internos, rutas y contexto completo; revisa el texto antes de compartirlo. Borrar una revisión no borra el historial original. «Borrar todas las revisiones y exportaciones» elimina las de este complemento, no el historial ni los registros de ejecución del agente. Los registros temporales están en `private/` y no se vuelven a leer como historial. Desinstalar no borra automáticamente los archivos del usuario; puedes eliminar la carpeta aparte.

## Interfaz, desarrollo y licencia

La interfaz de tarjetas admite temas claro y oscuro, chino simplificado e inglés. Presenta cómo usas la IA, cómo se comportó, la interacción social y tu observación personal privada, con fuentes, posibles lecturas y una pregunta abierta. Los experimentos requieren una intención. Tu observación personal queda fuera del resumen y de las exportaciones.

Ejecuta `npm test` para las pruebas automáticas. `node test/real-runtime.mjs dsh` y `node test/real-runtime.mjs codex` usan historiales ficticios, pero llaman a agentes y modelos reales y consumen cuota.

Código: Apache-2.0. El mapa de Melete incluido: CC BY 4.0; consulta [LICENSE](LICENSE) y [NOTICE](NOTICE). Es una versión inicial; la inclusión en la comunidad está pendiente.

## Comparativa de versiones de Melete

Las cuatro versiones comparten el mismo marco de cuatro espejos (cómo usas la IA, cómo se comportó la IA, interacción social y observación personal privada), y la observación personal queda fuera de las exportaciones por defecto. Se diferencian sobre todo en **dónde se instalan, qué historiales leen y lo completa que es su interfaz**:

| Versión | Cómo se usa | Qué historiales lee | Interfaz y puntos clave | Ideal para |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | Añádelo a cualquier herramienta de IA compatible con Skills (o sube la guía al chat web) y pide una revisión | Historiales de varias herramientas (DSH, Claude Code, Codex, WorkBuddy), archivos exportados o la conversación actual | Sin interfaz aparte: redacta la revisión en el propio chat, con scripts locales opcionales para generar imagen larga o HTML | Quienes usan varias herramientas de IA o quieren probar Melete directamente en el chat |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | Actívalo en Complementos de DSH y abre la revisión en la barra lateral | Solo el historial local de DSH | **Referencia completa**: 8 estilos de civilizaciones antiguas, muro de Voces, biblioteca de métodos, 9 idiomas, postales editables y **estadísticas sobre las herramientas y complementos que usaste** | Quienes usan DSH a diario y quieren la experiencia visual más completa junto al resumen de herramientas |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | Escribe `/melete` en Antigravity (o usa el asistente local opcional para fijar un botón en la barra lateral) | Solo el historial local de Antigravity | La misma interfaz completa y los 8 estilos que DSH; **usa por defecto un modelo local sin conexión**, y solo envía resúmenes anonimizados a la nube (sin acceso a archivos) si lo activas expresamente | Quienes usan Antigravity y quieren la interfaz completa manteniendo el control entre modo sin conexión y nube |
| [Melete for NovaDesk](https://github.com/yancanny/novadesk-plugin-melete) | Instálalo en NovaDesk y abre **Melete Debrief** en la barra lateral | DSH y Codex (**permite elegir ambos en una revisión conjunta**) | Diseño ligero en una sola columna para barras estrechas (sin temas antiguos, Voces ni biblioteca de métodos; chino simplificado e inglés); **cada IA lee solo su propio historial por separado** y al unirlos se vuelve a comprobar de dónde salió cada cita | Quienes usan DSH y Codex a la vez y prefieren una revisión conjunta limpia y directa |
