# `smc2-3d-viewer`

[English](README.md) | [Spanish / Español](README.es.md)

Visor 3D limpio y 100 % en el navegador para archivos de Sysmac Studio `.smc2` (y archivos comprimidos `.zip`).

## Demo en vivo

- **Aplicación web:** https://siegzeon0079.github.io/smc2-3d-viewer/
- **Privacidad:** procesamiento 100 % local en el navegador; los archivos `.smc2` / `.zip` se descomprimen y se renderizan en el cliente y nunca salen del navegador.

![Visor 3D de SMC2 — Escena de demostración procedimental integrada con controles cinemáticos y detección de colisiones BVH](docs/screenshot-demo.png)

## Funciones

- **Reproducción de movimiento (V4.1–V4.2):** Cargue trazas de movimiento locales `.csv` o `.json` en el panel plegable Motion Replay. Reproducción/Pausa, Restablecer, Bucles, velocidad de reproducción (`0.25x`–`2x`), exploración de la línea de tiempo y canales de traza interpolados controlan los mecanismos cargados en la ventana 3D.
- **Telemetría local en vivo opcional (V4.3):** Conéctese explícitamente desde el panel Motion Replay a un WebSocket local como `ws://localhost:8765`. Los fotogramas en vivo pueden controlar deslizadores de mecanismos asignados, pero el visor nunca se conecta automáticamente y, de forma predeterminada, permanece 100 % sin conexión y del lado del cliente; la validación local acepta únicamente endpoints de bucle invertido localhost.
- **Sistema de coordenadas diestro Z-up (mm)** coherente con las convenciones `W618` y transformaciones intrínsecas de Euler **`Z-Y-Z`** (`Rz(yaw) * Ry(pitch) * Rz(roll)`).
- **Análisis 100 % local en el navegador:** descomprime archivos `.smc2` / `.zip` localmente mediante `fflate` y renderiza mallas con Three.js; ningún archivo sale del navegador y no se requiere servidor backend.
- **Detección de colisiones BVH por pares (V2a):** fase amplia `Box3` + detección estrecha diferencial diferida con `three-mesh-bvh`, resaltado rojo no destructivo, indicador HUD de alerta, filtros de enlaces `Ignore Adjacent` y `Ignore Same-Model`, y activación de flanco ascendente de `Stop Sweep` ante una colisión.
- **Carcasas convexas `.hulobj` y trabajador `.obj` fuera del hilo principal (V2b):** decodifica carcasas binarias Protocol Buffers `.hulobj` para superposición de estructura alámbrica y colisión proxy rápida, analiza cargas Wavefront `.obj` (`>= 256 KB`) en un trabajador Web agrupado mediante Blob en línea y descubre recursos `CustomMechanics` / `.FileDetails/`.
- **Movimiento `CustomMechanics`, articulaciones de 4 barras y pinzas sincronizadas (V2c / V3a):** aplica transformaciones por pieza `<PartsOffset>`, crea controles lineales y rotatorios (`RotateCenterPosition` `ZAxis = XAxis × YAxis` alrededor de `partBBoxCenter + Offset`) a partir de `MechanicsMovableDirectionModel` / `MovableMotionPart*`, resuelve articulaciones planas cerradas de 4 barras `Hinge` (`MechanicsJointItem`) con bloqueo de rama en posición de reposo y agrupa mordazas con el mismo `StartIoName` en deslizadores multiobjetivo sincronizados.
- **Compilación portátil de archivo único:** se agrupa en un `dist/index.html` independiente mediante `vite-plugin-singlefile`.

## Puente de incrustación en iframe / `open-smc2`

El visor puede incrustarse en un iframe y controlarse mediante `postMessage`. Cuando está incrustado, envía `smc2ViewerReady` a su padre, acepta `loadSmc2Buffer` con un `ArrayBuffer` o `Uint8Array` más un `filename` opcional y acepta `focusAxis` con un nombre de eje. Las respuestas correspondientes son `smc2Loaded` y `axisFocused`.

Los mensajes solo se aceptan de `https://siegzeon0079.github.io`, orígenes HTTP de bucle invertido (`http://localhost:*` y `http://127.0.0.1:*`) o el origen `"null"` (para expedientes locales sin conexión `file://`). Se rechazan otros orígenes.

```js
viewerFrame.contentWindow.postMessage({
  type: "loadSmc2Buffer",
  buffer: smc2ArrayBuffer,
  filename: "embedded.smc2"
}, "https://siegzeon0079.github.io");

viewerFrame.contentWindow.postMessage(
  { type: "focusAxis", axisName: "AxisA" },
  "https://siegzeon0079.github.io"
);
```

## Comandos

```bash
npm install
npm run dev      # servidor de desarrollo local de Vite
npm run lint     # eslint src tests
npm test         # vitest run
npm run build    # dist/index.html portable de archivo único
node scripts/batch_smoke_test.mjs <path-to-samples-dir>  # comprobación de lectura de archivos
```

**Estado:** `v0.4.2` — puente de incrustación y 65 pruebas Vitest aprobadas (al momento de esta versión).

## Avisos y exenciones de responsabilidad

### Marcas registradas y no afiliación
OMRON y Sysmac Studio son marcas registradas de OMRON Corporation. Otras marcas de automatización de terceros (incluidas CKD, Festo, IAI, OnRobot, Oriental Motor y SCHUNK) son marcas registradas de sus respectivos propietarios. Este proyecto es una herramienta independiente de código abierto y no está afiliado, respaldado ni soportado por OMRON Corporation ni por ningún fabricante de hardware.

### Derechos de autor y política de ingeniería limpia
El código fuente de este repositorio está licenciado bajo la [Licencia MIT](LICENSE); las dependencias de ejecución de código abierto de terceros están documentadas en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No se incluyen ni distribuyen archivos propietarios `.smc2`, mallas CAD, manuales ni ShapeScripts de proveedores en este repositorio; la escena de demostración integrada se genera 100 % de forma procedimental a partir de cajas y cilindros primitivos.

### Desarrollo asistido por IA
Se utilizaron herramientas de ingeniería de software asistidas por IA durante el diseño, la implementación, las pruebas y la documentación de este proyecto. Todo el código, las pruebas y las versiones son revisados y verificados por el responsable de mantenimiento del repositorio.

### Solo herramienta visual/educativa (sin clasificación de seguridad)
La visualización cinemática y las comprobaciones geométricas de colisiones BVH se proporcionan únicamente con fines educativos y de visualización fuera de línea y no tienen clasificación de seguridad; no confíe en este visor para seguridad de máquinas, certificación de holgura física ni puesta en marcha de PLC sin verificación en el mundo real.
