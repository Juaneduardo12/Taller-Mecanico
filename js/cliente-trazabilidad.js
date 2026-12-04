// =========================================
// RESPALDO DE TRAZABILIDAD DEL CLIENTE
//
// El cliente consulta SOLO lo de sus propios servicios (la base de datos lo garantiza):
// qué producto o insumo se usó, de qué lote, qué proveedor y entrega lo surtió, y qué
// empleado lo recibió y lo aplicó. También puede descargar el respaldo en PDF.
//
// Requiere: supabase.js y guard.js (cargados antes), jsPDF (ya está en cliente.html)
// y haber corrido sql/trazabilidad.sql.
// =========================================
(async function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    if (!$('vista-trazabilidad') || !window.sesionLista) return;

    const perfil = await window.sesionLista;
    if (!perfil || perfil.rol !== 'cliente') return;

    const estado = $('estadoMiTrazabilidad');
    const lista = $('listaMiTrazabilidad');
    const botonPdf = $('botonPdfTrazabilidad');
    const ZONA = 'America/Mexico_City';

    let filas = [];
    let mensajeNormal = '';

    // ---------- Utilidades ----------
    function crear(etiqueta, clase, texto) {
        const el = document.createElement(etiqueta);
        if (clase) el.className = clase;
        if (texto !== undefined) el.textContent = texto;
        return el;
    }

    function textoFecha(fecha) {
        if (!fecha) return 'No aplica';
        return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
            timeZone: 'UTC', day: '2-digit', month: 'long', year: 'numeric'
        });
    }

    function textoFechaHora(iso) {
        return new Date(iso).toLocaleString('es-MX', {
            timeZone: ZONA, day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
        });
    }

    const textoCantidad = (r) => Number(r.cantidad).toLocaleString('es-MX', { maximumFractionDigits: 2 }) + ' ' + r.unidad;

    // Los datos de cada registro, en el orden en que se muestran y se imprimen
    function datos(r) {
        return [
            ['Servicio', r.servicio || 'Servicio del taller'],
            ['Lote', r.codigo_lote],
            ['Caducidad del lote', textoFecha(r.fecha_caducidad)],
            ['Cantidad utilizada', textoCantidad(r)],
            ['Proveedor', r.proveedor],
            ['Entrega del proveedor', r.entrega_documento + ' (recibida el ' + textoFecha(r.fecha_recepcion) + ')'],
            ['Recibió en el taller', r.recibido_por],
            ['Aplicó el producto', r.usado_por]
        ];
    }

    // ---------- Pantalla ----------
    function tarjeta(r) {
        const caja = crear('article', 'traz-tarjeta');

        const encabezado = crear('div', 'traz-encabezado');
        encabezado.appendChild(crear('h3', '', r.producto));
        encabezado.appendChild(crear('span', 'traz-fecha', textoFechaHora(r.fecha_uso)));
        caja.appendChild(encabezado);

        datos(r).forEach(([etiqueta, valor]) => {
            const p = crear('p', 'cita-detalle');
            p.appendChild(crear('strong', '', etiqueta + ': '));
            p.append(valor);
            caja.appendChild(p);
        });

        return caja;
    }

    async function cargar() {
        estado.textContent = 'Cargando tu respaldo...';

        const { data, error } = await db.rpc('mi_trazabilidad');

        if (error) {
            lista.replaceChildren();
            estado.textContent = 'No se pudo cargar tu respaldo de trazabilidad. Inténtalo más tarde.';
            return;
        }

        filas = data || [];
        lista.replaceChildren(...filas.map(tarjeta));
        botonPdf.disabled = filas.length === 0;

        estado.textContent = filas.length
            ? filas.length + (filas.length === 1 ? ' producto usado en tus servicios' : ' productos usados en tus servicios')
            : 'Todavía no hay productos o insumos registrados en tus servicios.';
        mensajeNormal = estado.textContent;
    }

    // ---------- PDF ----------
    const ARCOIRIS = [[255, 59, 59], [255, 159, 28], [255, 225, 77], [61, 220, 132], [0, 234, 255], [77, 124, 255], [176, 77, 255]];

    // Dibuja el respaldo en el documento (el mismo para computadora, Android e iPhone)
    function armarPdf(doc) {
        const ANCHO = 210;
        const MARGEN = 18;
        const UTIL = ANCHO - MARGEN * 2;
        const LIMITE = 268; // abajo de esto se pasa a otra hoja

        function encabezadoPagina(grande) {
            doc.setFillColor(13, 17, 23);
            doc.rect(0, 0, ANCHO, grande ? 38 : 16, 'F');
            const franja = ANCHO / ARCOIRIS.length;
            ARCOIRIS.forEach((c, i) => {
                doc.setFillColor(c[0], c[1], c[2]);
                doc.rect(i * franja, grande ? 38 : 16, franja + 0.3, 2, 'F');
            });

            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            if (grande) {
                doc.setFontSize(20);
                doc.text('Respaldo de trazabilidad', MARGEN, 19);
                doc.setFontSize(10);
                doc.setTextColor(0, 234, 255);
                doc.text('OMEGA MECHANIC  |  Taller automotriz', MARGEN, 28);
            } else {
                doc.setFontSize(11);
                doc.text('OMEGA MECHANIC  |  Respaldo de trazabilidad', MARGEN, 10);
            }
        }

        encabezadoPagina(true);
        let y = 52;

        doc.setTextColor(30, 30, 30);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.text(perfil.nombre || perfil.email || 'Cliente', MARGEN, y);
        y += 6;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(90, 90, 90);
        doc.text('Emitido el ' + new Date().toLocaleDateString('es-MX', { timeZone: ZONA, day: '2-digit', month: 'long', year: 'numeric' }) +
            '  |  ' + filas.length + (filas.length === 1 ? ' registro' : ' registros'), MARGEN, y);
        y += 7;

        const intro = doc.splitTextToSize(
            'Este documento respalda los productos e insumos usados en tus servicios: el lote del que provienen, ' +
            'el proveedor y la entrega que los surtió, y los empleados que los recibieron y aplicaron.', UTIL);
        doc.text(intro, MARGEN, y);
        y += intro.length * 4.6 + 6;

        filas.forEach((r) => {
            const pares = datos(r).map(([etiqueta, valor]) => ({
                etiqueta: etiqueta,
                lineas: doc.splitTextToSize(valor, UTIL - 52)
            }));
            const alto = 13 + pares.reduce((total, p) => total + Math.max(1, p.lineas.length) * 4.8, 0) + 3;

            if (y + alto > LIMITE) {
                doc.addPage();
                encabezadoPagina(false);
                y = 28;
            }

            doc.setFillColor(244, 246, 248);
            doc.rect(MARGEN, y, UTIL, alto, 'F');
            doc.setFillColor(0, 200, 220);
            doc.rect(MARGEN, y, 1.6, alto, 'F');

            doc.setTextColor(20, 20, 20);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11);
            doc.text(doc.splitTextToSize(r.producto, UTIL - 62), MARGEN + 6, y + 7);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8.5);
            doc.setTextColor(100, 100, 100);
            doc.text(textoFechaHora(r.fecha_uso), MARGEN + UTIL - 4, y + 7, { align: 'right' });

            let linea = y + 14;
            pares.forEach((p) => {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(60, 60, 60);
                doc.text(p.etiqueta.toUpperCase(), MARGEN + 6, linea);

                doc.setFont('helvetica', 'normal');
                doc.setFontSize(9.5);
                doc.setTextColor(20, 20, 20);
                doc.text(p.lineas, MARGEN + 52, linea);
                linea += Math.max(1, p.lineas.length) * 4.8;
            });

            y += alto + 5;
        });

        // Pie de página en todas las hojas
        const total = doc.getNumberOfPages();
        for (let i = 1; i <= total; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(120, 120, 120);
            doc.text('OMEGA MECHANIC  |  Cuernavaca, Morelos  |  Tel. 777 504 1214', MARGEN, 286);
            doc.text('Página ' + i + ' de ' + total, ANCHO - MARGEN, 286, { align: 'right' });
        }

    }

    async function generarPdf() {
        // iPhone: la pestaña donde se abrirá el PDF se reserva ahora, dentro del toque
        const ventana = window.OmegaPdf ? OmegaPdf.reservarVentana() : null;
        botonPdf.disabled = true;
        estado.textContent = 'Preparando tu PDF...';

        try {
            const doc = await OmegaPdf.nuevoDoc();
            armarPdf(doc);
            await OmegaPdf.entregar(doc, 'respaldo-trazabilidad-omega-mechanic.pdf', { ventana: ventana, donde: estado });
            estado.textContent = mensajeNormal;
        } catch (e) {
            if (window.OmegaPdf) OmegaPdf.liberarVentana(ventana);
            estado.textContent = e && e.message === 'jspdf'
                ? 'No se pudo cargar el generador de PDF. Revisa tu conexión a internet.'
                : 'No se pudo generar el PDF. Inténtalo de nuevo.';
        } finally {
            botonPdf.disabled = filas.length === 0;
        }
    }

    botonPdf.addEventListener('click', generarPdf);

    await cargar();
})();
