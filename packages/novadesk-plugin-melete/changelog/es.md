# Historial de cambios
## 0.3.4 — 2026.12.15

- Corrige el botón «Ver el diálogo original y el contexto» de las pruebas de la tarjeta para que abra el pasaje correspondiente, y restaura los estilos de enlaces de cita y paginador que faltaban en las compilaciones públicas.

## 0.3.3 — 2026.12.15

- Las tarjetas de repaso ahora empiezan con un juicio claro, no con el resumen del suceso; el suceso concreto pasa a la primera frase del cuerpo. La tarjeta se despliega en su sitio para mostrar por qué ocurrió, las pruebas y el detalle. Desaparecen el panel lateral, el recuento de fuentes, «Revisar» y el adorno lateral en medialuna.
- La portada quita el título «Voces» para que las citas empiecen antes; «Herramientas y entorno» queda justo antes de la cobertura.
- Las etiquetas y los criterios de dirección se reescribieron en lenguaje llano («Qué sostiene el juicio» / «Otra explicación»). Las instrucciones piden una posición imparcial pero una conclusión explícita cuando la evidencia alcance, y llamar a la IA como es habitual en el idioma de salida, sin usar «eso» para referirse a ella.
- La pantalla de espera se actualiza cada 0,4 s, distingue entre revisar y leer, muestra la fase actual del agente de origen y el estado de cada fuente, e indica organización, síntesis, pulido y guardado.
- La sección Voces de la página de inicio mezcla ya tarjetas de IA y de amigos casi por igual. Se quitó el subtítulo y el formulario para añadir tarjetas, y en pantallas anchas las tarjetas llenan toda la altura disponible.
- Las cápsulas de tiempo y modelo tienen ahora el mismo ancho, las brújulas de las ocho civilizaciones son más detalladas y en DSH se puede volver a mover la ventana arrastrando la zona superior del título.
- Muestra el progreso de lectura mientras se leen los registros locales. El recuento se calcula en el equipo y no añade llamadas al modelo.
- Ahora se combinan los proveedores de complementos con sesión iniciada de `plugin-providers.json` de NovaDesk en la lista de proveedores de resumen junto con `providers.json`.

## 0.3.2 — 2026.12.12

- Al interrumpir un análisis, el panel sigue correctamente el progreso del siguiente que inicies.
- Ahora puedes interrumpir un análisis en curso sin guardar un borrador parcial y volver a iniciarlo de inmediato. Si un análisis falla, se muestran detalles seguros de diagnóstico (etapa, estado HTTP o código de error) debajo del mensaje.
- En la página de inicio, las figuras se giran y siguen huyendo si las persigues con el puntero. Al alejarlo, regresan despacio.
- Gracias a @Clever530 por la implementación original y las pruebas de interrupción y diagnóstico.

## 0.3.1 — 2026.12.10

- Las referencias se cotejan con el texto original antes de guardar. Si no hay un registro de cambios en el idioma elegido, se muestra en inglés.
- Garantiza que la carpeta de exportaciones exista antes de abrirla y vuelve a abrir dicha carpeta si el archivo ya no está.
- Añade soporte completo de coreano (`한국어`) en la interfaz, entrada lateral (`복기`), prompts, catálogo de 16 métodos, HTML interactivo sin conexión y las 62 entradas de Voces.
- Añade historial de cambios en 9 idiomas (`CHANGELOG.md` + `changelog/<lang>.md`) con cambio automático según el idioma activo y respaldo en inglés.
- Suaviza la órbita del Sol y la Luna en un arco continuo con desvanecimiento en el horizonte, eliminando saltos a mediodía/medianoche y cortes bruscos a las 6:00/18:00.
- Acelera la generación con referencias cortas en memoria (`[E01]` + verificación de ancla corta, retrocompatible), prefijo compartido en los tres dominios públicos para Prefix Cache (manteniendo Autoobservación estrictamente aislada) y caché local incremental de sesiones.

## 0.3.0 — 2026.12.09 Kairos Pro

- Simplifica la portada con Cápsula del Tiempo, Cápsula de Modelo y la transición «Entrar en el espacio-tiempo» con diales de las ocho civilizaciones.
- Unifica compartir y exportar HTML interactivo detallado en un solo panel y corrige la apertura de carpetas en Windows, macOS y Linux.
