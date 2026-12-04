// =========================================
// PDF: ENTREGA EN COMPUTADORA Y CELULAR
//
// El PDF es SIEMPRE el mismo documento: lo arman cliente-citas.js y cliente-trazabilidad.js con
// el mismo código y el mismo diseño, sin importar si se abre desde computadora, Android o iPhone.
// Este archivo solo se encarga de ENTREGARLO bien en cada dispositivo:
//
//   - Computadora y Android: se descarga solo.
//   - iPhone: se abre en el visor de Safari (trae "Guardar" y "Compartir"), porque ahí las
//     descargas automáticas no funcionan bien.
//   - Siempre queda un aviso con "Abrir PDF" y, en celular, "Compartir o guardar" (Archivos,
//     WhatsApp, Drive...), por si el navegador bloqueó la descarga (pasa en los navegadores
//     de WhatsApp, Instagram y Facebook).
//
// Requiere: jsPDF (ya lo carga cliente.html).
// =========================================
(function () {
    'use strict';

    const espera = () => window.OMEGA_PDF_ESPERA_MS || 10000;

    const agente = navigator.userAgent || '';
    const esIOS = /iPad|iPhone|iPod/.test(agente) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const esMovil = esIOS || /Android|Mobile/i.test(agente);

    // jsPDF carga con "defer": en un celular lento puede tardar un poco
    function esperar(condicion, ms) {
        return new Promise((resolver) => {
            const inicio = Date.now();
            (function revisar() {
                if (condicion()) return resolver(true);
                if (Date.now() - inicio > ms) return resolver(false);
                setTimeout(revisar, 100);
            })();
        });
    }

    // Documento A4, igual en todos los dispositivos.
    // Lanza Error('jspdf') si el generador de PDF no alcanzó a cargar.
    async function nuevoDoc() {
        const hay = await esperar(() => window.jspdf && window.jspdf.jsPDF, espera());
        if (!hay) throw new Error('jspdf');
        return new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    }

    let urlActual = null;

    // iPhone: abre ahora una pestaña en blanco (dentro del toque del usuario) para llenarla
    // cuando el PDF esté listo. Si se espera hasta después, Safari la bloquea.
    function reservarVentana() {
        if (!esIOS) return null;
        try {
            const ventana = window.open('', '_blank');
            if (ventana && ventana.document) {
                ventana.document.write('<meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">Preparando tu PDF...</p>');
            }
            return ventana || null;
        } catch (e) {
            return null;
        }
    }

    function liberarVentana(ventana) {
        try { if (ventana && !ventana.closed) ventana.close(); } catch (e) { /* nada */ }
    }

    function mostrarResultado(datos) {
        document.querySelectorAll('.pdf-resultado').forEach((n) => n.remove());

        const caja = document.createElement('div');
        caja.className = 'pdf-resultado';
        caja.setAttribute('role', 'status');

        const texto = document.createElement('p');
        texto.className = 'pdf-resultado-texto';
        texto.textContent = datos.abierto
            ? 'Tu PDF está listo. Si no se descargó solo, usa uno de los botones.'
            : 'Tu PDF está listo. Toca «Abrir PDF» para verlo y guardarlo.';

        const acciones = document.createElement('div');
        acciones.className = 'pdf-resultado-acciones';

        const abrir = document.createElement('a');
        abrir.className = 'boton-primario';
        abrir.href = datos.url;
        abrir.target = '_blank';
        abrir.rel = 'noopener';
        abrir.textContent = 'Abrir PDF';
        acciones.appendChild(abrir);

        if (esMovil && datos.puedeCompartir) {
            const compartir = document.createElement('button');
            compartir.type = 'button';
            compartir.className = 'boton-secundario';
            compartir.textContent = 'Compartir o guardar';
            compartir.addEventListener('click', async () => {
                try {
                    await navigator.share({ files: [datos.archivo], title: datos.nombre.replace(/\.pdf$/i, '') });
                } catch (e) {
                    if (!e || e.name !== 'AbortError') {
                        texto.textContent = 'No se pudo abrir el menú de compartir. Usa «Abrir PDF».';
                    }
                }
            });
            acciones.appendChild(compartir);
        }

        caja.append(texto, acciones);

        const donde = datos.donde;
        if (donde && donde.parentNode) donde.parentNode.insertBefore(caja, donde.nextSibling);
        else document.body.appendChild(caja);
    }

    // Entrega el documento ya armado. Opciones: { ventana, donde }
    //   ventana: lo que devolvió reservarVentana() (solo iPhone)
    //   donde:   elemento después del cual se muestra el aviso con los botones
    async function entregar(doc, nombre, opciones) {
        const o = opciones || {};
        const blob = doc.output('blob');

        if (urlActual) URL.revokeObjectURL(urlActual);
        const url = URL.createObjectURL(blob);
        urlActual = url;

        let archivo = null;
        try { archivo = new File([blob], nombre, { type: 'application/pdf' }); } catch (e) { archivo = null; }
        const puedeCompartir = Boolean(archivo && navigator.canShare && navigator.share && navigator.canShare({ files: [archivo] }));

        let abierto = false;
        if (esIOS) {
            // El iPhone no respeta las descargas automáticas: se abre en el visor de Safari
            if (o.ventana && !o.ventana.closed) {
                try { o.ventana.location.href = url; abierto = true; } catch (e) { abierto = false; }
            }
        } else {
            const enlace = document.createElement('a');
            enlace.href = url;
            enlace.download = nombre;
            enlace.rel = 'noopener';
            enlace.style.display = 'none';
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
            abierto = true;
        }

        mostrarResultado({ donde: o.donde, nombre: nombre, url: url, archivo: archivo, puedeCompartir: puedeCompartir, abierto: abierto });
        return { url: url, abierto: abierto, puedeCompartir: puedeCompartir };
    }

    window.OmegaPdf = {
        nuevoDoc: nuevoDoc,
        entregar: entregar,
        reservarVentana: reservarVentana,
        liberarVentana: liberarVentana
    };
})();
