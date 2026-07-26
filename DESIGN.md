# Sistema de diseño — Family Points

Fuente de verdad visual del proyecto. Léelo antes de tocar `styles.css`, `index.html`
o cualquier render de `app.js`. No te desvíes sin aprobación explícita.

## Contexto de producto
- **Qué es:** app web para que dos adultos lleven la cuenta de quién se queda con los peques mientras el otro sale.
- **Para quién:** una pareja (o los adultos de una casa). Los "jugadores" son ellos, no los niños.
- **Sector:** apps de organización familiar y tareas domésticas (Cozi, OurHome, Sweepy, Habitica, Finch).
- **Tipo:** web app de uso diario, primero móvil.

## La idea que manda sobre todo
> **«Es nuestra».** Cálida y con personajes, sin ser infantil.

Cada decisión de diseño sirve a eso. Si una propuesta no lo refuerza, se descarta.

## Por qué NO nos parecemos a la categoría
Las apps del sector están diseñadas para **padres gestionando niños**: el personaje es un
premio para el crío y la clasificación es un cuadro de tareas. Family Points son **dos
adultos llevando cuentas entre iguales**. El lenguaje kawaii-azul-gamificado infantiliza
una conversación entre adultos.

El registro correcto es el de un **cuaderno de cuentas doméstico compartido**: cálido,
legible, con la letra de la casa. No un cuadro de tareas.

## Dirección estética
- **Dirección:** orgánica / doméstica con carácter artesanal.
- **Nivel de decoración:** intencionado. Textura de papel muy sutil (puntos a 22px, opacidad ~5%). Nada de adornos, blobs ni ilustraciones de relleno.
- **Ánimo:** algo que vive en la cocina, no software de empresa.
- **Referencias mirados:** habitica.com (pixel-art, morado), cozi.com (azul + foto de stock), sweepy.app (azul + 3D acolchado). Son el mapa de lo que hay que evitar.

## Prohibiciones
Azul y morado como color de marca · degradados · 3D brillante o claymorphism ·
mascotas kawaii con ojos en objetos · fotos de stock de familias sonriendo ·
mismo radio de esquina en todos los elementos · `system-ui` como fuente de display.

## Tipografía
- **Display y números del marcador:** **Fraunces** (variable, 400–900). Serif suave con carácter; sensación de cuaderno y de casa. Es el mayor diferenciador: la categoría es 100% sans geométrica.
- **Cuerpo, interfaz y datos:** **Instrument Sans** (variable, 400–700). Neutral, no pelea con el display. `font-variant-numeric: tabular-nums` en todo lo que sea cifra alineada.
- **Carga:** autoalojadas en `public/fonts/*.woff2` (subconjunto latino, ~97 KB). **Obligatorio:** la CSP del proyecto es `style-src 'self'`, así que Google Fonts queda bloqueado. Además así funcionan sin conexión con el service worker.
- **Licencia:** ambas SIL OFL 1.1. Ver `public/fonts/LICENSE.md`.
- **Escala:** 11 / 12 / 13 / 14 / 16 / 19 / 24 / 32 / 44 / 62px. Display siempre ≥24px y con `letter-spacing:-.02em`.

## Color
- **Enfoque:** contenido. Un acento con pigmento sobre neutros cálidos; el color significa algo.

| Papel | Claro | Oscuro | Uso |
|---|---|---|---|
| Fondo | `#FBF6F0` crema | `#1A1310` | Lienzo |
| Superficie | `#FFFFFF` | `#241B17` | Tarjetas |
| Papel | `#F4EBE1` | `#2E231D` | Cabeceras de día, fondos hundidos |
| Texto | `#2A1E1A` tinta | `#F3E9E0` | Cálido, nunca gris azulado |
| Apagado | `#7A6A62` | `#B3A197` | Secundario |
| Borde | `#E8DDD2` | `#3A2C25` | Líneas |
| **Terracota** | `#E2593A` | `#FF7F5F` | Acento principal, acciones |
| **Pino** | `#2F6F5E` | `#5BA48D` | Apoyo, éxito, turno abierto |
| **Mostaza** | `#C98A16` | `#E3AC4A` | Aviso |
| **Ciruela** | `#7D4A6B` | `#B87CA0` | Cuarto color de miembro |

- **Colores de miembro** (por orden): ciruela, pino, terracota, mostaza, teal `#2C7A8C`, ladrillo `#A64B3A`.
- **Modo oscuro:** superficies cálidas rediseñadas, no invertidas. Los acentos suben en luminosidad ~15% para mantener contraste.
- **Contraste:** tinta sobre crema 13,4:1. Apagado sobre crema 4,6:1. Terracota sobre blanco 4,1:1 → **solo para texto ≥18px, iconos o fondos de botón con texto blanco**, nunca para texto pequeño sobre crema.

## Espaciado
- **Base:** 4px. Escala 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64.
- **Densidad:** cómoda.
- **Táctil:** mínimo 44×44px en móvil. Las líneas del cuaderno son objetivos completos.

## Layout
- **Enfoque:** híbrido. Cabecera y marcador editoriales; datos en rejilla disciplinada.
- **Ancho máximo:** 920px.
- **Radios jerárquicos:** 6px controles pequeños · 10px campos y botones · 16px tarjetas · 999px píldoras. **Nunca el mismo radio en todo.**

### El patrón cuaderno (el más importante)
La lista de turnos **no es un formulario**. En reposo cada turno es una línea legible:

```
● 09:00 – 13:00        4 pts
  Papá · mercado
```

Al tocarla se abre el editor con los campos. Un toque más para editar, cero ruido para
leer. Agrupada por día con cabecera y total (`Hoy · 7 pts`), del más reciente al más antiguo.

**Nunca** volver a renderizar todos los campos de todos los turnos a la vez.

### Retratos
Los avatares pixel-art son **retratos de los adultos**, no mascotas de recompensa.
Van a 44px en el marcador (no 30px), con `image-rendering: pixelated` y fondo de papel.

## Motion
- **Enfoque:** intencionado y corto.
- **Duración:** micro 120ms · entrada 180ms · abrir editor 200ms.
- **Easing:** entrada `ease-out`, salida `ease-in`.
- Respetar siempre `prefers-reduced-motion: reduce` (ya implementado).

## Registro de decisiones
| Fecha | Decisión | Razón |
|---|---|---|
| 2026-07-26 | Sistema inicial creado con `/design-consultation` | La UI genérica no venía de defectos sino de falta de dirección |
| 2026-07-26 | Prohibido el azul y el morado | Los tres competidores mirados los usan; es la convergencia de la categoría |
| 2026-07-26 | Serif (Fraunces) para display y cifras | Único diferenciador tipográfico real frente a un sector 100% sans |
| 2026-07-26 | Cuaderno en vez de tabla-formulario | La pantalla de uso diario eran 8 campos por turno, ~100 cajas idénticas en móvil |
| 2026-07-26 | Fuentes autoalojadas | `style-src 'self'` bloquea Google Fonts, y así la PWA funciona sin conexión |
