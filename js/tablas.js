// =========================================
// TABLAS DEL PANEL: ORDENAR, BUSCAR Y VISTA DE TARJETAS EN CELULAR
//
// Funciona con cualquier tabla con la clase "tabla" sin tocar el código que la llena:
//   - Ordenar: clic en el título de una columna (flechas ▲▼). Ordena alfabéticamente en
//     español (ignora acentos y mayúsculas), y los números y las fechas por su valor real.
//   - Buscar: cuadro de búsqueda arriba de cada tabla.
//   - Paginar: 10, 25, 50 o 100 filas por página, con resumen "Mostrando 1-10 de 25".
//   - Exportar: botón "Exportar CSV" (abre en Excel; respeta la búsqueda y el orden).
//   - Celular: copia el título de cada columna a sus celdas (para las tarjetas)
//     y agrega un selector "Ordenar por".
//
// Si una celda tiene el atributo data-orden, ese valor se usa para ordenar
// (por ejemplo, la fecha completa en lugar del texto "mié, 11 nov 2026").
//
// Cargar al final, después de los demás scripts del panel.
// =========================================
(function () {
    'use strict';

    const REGEX_NUMERO = /^\$?-?\d[\d,]*(\.\d+)?$/;

    const quitarAcentos = (texto) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const esVacio = (texto) => texto === '' || texto === '—' || texto === '-';
    const esNumero = (texto) => REGEX_NUMERO.test(texto);
    const aNumero = (texto) => parseFloat(texto.replace(/[$,]/g, ''));

    function comparar(a, b) {
        if (esNumero(a) && esNumero(b)) return aNumero(a) - aNumero(b);
        return a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true });
    }

    function valorOrden(celda) {
        if (!celda) return '';
        const valor = celda.getAttribute('data-orden');
        return (valor !== null ? valor : celda.textContent).trim();
    }

    // Una celda de CSV entre comillas; evita que Excel ejecute fórmulas ("=", "@", "+x", "-x")
    function celdaCsv(texto) {
        let t = String(texto).replace(/\s+/g, ' ').trim();
        if (/^[=@]|^[+\-](?!\d)/.test(t)) t = "'" + t;
        return '"' + t.replace(/"/g, '""') + '"';
    }

    function nombreArchivo(titulo) {
        const base = quitarAcentos(titulo).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
        const hoy = new Date().toISOString().slice(0, 10);
        return (base || 'tabla') + '-' + hoy + '.csv';
    }

    function iniciar(tabla) {
        const cuerpo = tabla.querySelector('tbody');
        const cabecera = tabla.querySelector('thead');
        const contenedor = tabla.closest('.tabla-contenedor');
        if (!cuerpo || !cabecera || !contenedor || !contenedor.parentNode) return;

        // Filas por página: 10 por defecto; una tabla puede pedir otra con data-por-pagina="50" (10, 25, 50 o 100)
        const pedida = Number(tabla.dataset.porPagina);
        const estado = { columna: -1, direccion: 1, busqueda: '', pagina: 1, porPagina: [10, 25, 50, 100].includes(pedida) ? pedida : 10 };
        let ocupado = false; // evita que nuestros propios cambios disparen el observador

        // ---------- Barra de herramientas: buscador + ordenar (celular) ----------
        const herramientas = document.createElement('div');
        herramientas.className = 'tabla-herramientas';

        const buscador = document.createElement('input');
        buscador.type = 'search';
        buscador.className = 'tabla-buscador';
        buscador.placeholder = 'Buscar en la tabla...';
        buscador.setAttribute('aria-label', 'Buscar en la tabla');

        const ordenMovil = document.createElement('div');
        ordenMovil.className = 'orden-movil';
        const selector = document.createElement('select');
        selector.setAttribute('aria-label', 'Ordenar por');
        const botonDireccion = document.createElement('button');
        botonDireccion.type = 'button';
        botonDireccion.className = 'orden-direccion';
        botonDireccion.setAttribute('aria-label', 'Cambiar el sentido del orden');
        ordenMovil.append(selector, botonDireccion);

        const botonExportar = document.createElement('button');
        botonExportar.type = 'button';
        botonExportar.className = 'tabla-exportar';
        botonExportar.textContent = 'Exportar CSV';
        botonExportar.title = 'Descarga esta tabla para abrirla en Excel';

        herramientas.append(buscador, ordenMovil, botonExportar);
        contenedor.parentNode.insertBefore(herramientas, contenedor);

        const sinResultados = document.createElement('p');
        sinResultados.className = 'estado-tabla sin-resultados';
        sinResultados.textContent = 'No hay resultados para tu búsqueda.';
        sinResultados.hidden = true;
        contenedor.parentNode.insertBefore(sinResultados, contenedor.nextSibling);

        // ---------- Pie: resumen y paginación ----------
        const pie = document.createElement('div');
        pie.className = 'tabla-pie';
        pie.hidden = true;

        const resumen = document.createElement('span');
        resumen.className = 'tabla-resumen';
        resumen.setAttribute('aria-live', 'polite');

        const paginacion = document.createElement('div');
        paginacion.className = 'tabla-paginacion';

        const etiquetaFilas = document.createElement('label');
        etiquetaFilas.className = 'tabla-por-pagina';
        etiquetaFilas.append('Filas por página');
        const selectorFilas = document.createElement('select');
        selectorFilas.setAttribute('aria-label', 'Filas por página');
        [10, 25, 50, 100].forEach((n) => {
            const o = document.createElement('option');
            o.value = String(n);
            o.textContent = String(n);
            selectorFilas.appendChild(o);
        });
        selectorFilas.value = String(estado.porPagina);
        etiquetaFilas.appendChild(selectorFilas);

        const botonAnterior = document.createElement('button');
        botonAnterior.type = 'button';
        botonAnterior.className = 'pag-boton';
        botonAnterior.textContent = '‹';
        botonAnterior.setAttribute('aria-label', 'Página anterior');

        const indicador = document.createElement('span');
        indicador.className = 'pag-indicador';

        const botonSiguiente = document.createElement('button');
        botonSiguiente.type = 'button';
        botonSiguiente.className = 'pag-boton';
        botonSiguiente.textContent = '›';
        botonSiguiente.setAttribute('aria-label', 'Página siguiente');

        paginacion.append(etiquetaFilas, botonAnterior, indicador, botonSiguiente);
        pie.append(resumen, paginacion);
        contenedor.parentNode.insertBefore(pie, sinResultados.nextSibling);

        // ---------- Títulos de columna ----------
        const titulos = () => Array.from(cabecera.querySelectorAll('th'));
        const esOrdenable = (th) => !/^acciones$/i.test(th.textContent.trim());

        function prepararCabecera() {
            const ths = titulos();

            ths.forEach((th) => {
                if (!esOrdenable(th) || th.dataset.ordenable === '1') return;
                th.dataset.ordenable = '1';
                th.classList.add('ordenable');
                th.tabIndex = 0;
                th.setAttribute('aria-sort', 'none');
                th.title = 'Ordenar por esta columna';
                th.addEventListener('click', () => ordenarPor(titulos().indexOf(th)));
                th.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        ordenarPor(titulos().indexOf(th));
                    }
                });
            });

            // Selector de celular
            selector.replaceChildren();
            const sin = document.createElement('option');
            sin.value = '-1';
            sin.textContent = 'Ordenar por...';
            selector.appendChild(sin);
            ths.forEach((th, i) => {
                if (!esOrdenable(th)) return;
                const o = document.createElement('option');
                o.value = String(i);
                o.textContent = th.textContent.trim();
                selector.appendChild(o);
            });
            selector.value = String(estado.columna);
        }

        function actualizarControles() {
            titulos().forEach((th, i) => {
                if (!th.dataset.ordenable) return;
                const activa = i === estado.columna;
                th.setAttribute('aria-sort', activa ? (estado.direccion === 1 ? 'ascending' : 'descending') : 'none');
            });
            selector.value = String(estado.columna);
            botonDireccion.textContent = estado.direccion === 1 ? '▲' : '▼';
            botonDireccion.disabled = estado.columna < 0;
        }

        // ---------- Títulos en cada dato (tarjetas de celular) y columnas numéricas ----------
        function etiquetar() {
            const nombres = titulos().map((th) => th.textContent.trim());
            const filas = Array.from(cuerpo.rows);

            filas.forEach((fila, indice) => {
                if (fila._orig === undefined) fila._orig = indice;
                Array.from(fila.cells).forEach((celda, i) => {
                    const nombre = nombres[i];
                    if (nombre && celda.getAttribute('data-label') !== nombre) celda.setAttribute('data-label', nombre);
                });
            });

            // Las columnas con solo números se alinean a la derecha
            titulos().forEach((th, i) => {
                const valores = filas
                    .map((fila) => (fila.cells[i] ? fila.cells[i].textContent.trim() : ''))
                    .filter((v) => !esVacio(v));
                const numerica = esOrdenable(th) && valores.length > 0 && valores.every(esNumero);
                th.classList.toggle('col-num', numerica);
                filas.forEach((fila) => {
                    if (fila.cells[i]) fila.cells[i].classList.toggle('col-num', numerica);
                });
            });
        }

        // ---------- Ordenar ----------
        function aplicarOrden() {
            const filas = Array.from(cuerpo.rows);
            if (!filas.length) return;

            let claves;
            if (estado.columna < 0) {
                claves = filas.map((fila) => ({ fila, orig: fila._orig || 0 }));
                claves.sort((x, y) => x.orig - y.orig);
            } else {
                claves = filas.map((fila) => {
                    const valor = valorOrden(fila.cells[estado.columna]);
                    return { fila, vacio: esVacio(valor), valor, orig: fila._orig || 0 };
                });
                claves.sort((x, y) => {
                    if (x.vacio && y.vacio) return x.orig - y.orig;
                    if (x.vacio) return 1;   // los vacíos siempre quedan al final
                    if (y.vacio) return -1;
                    const r = comparar(x.valor, y.valor) * estado.direccion;
                    return r !== 0 ? r : x.orig - y.orig;
                });
            }

            ocupado = true;
            cuerpo.append(...claves.map((c) => c.fila));
            observadorCuerpo.takeRecords();
            ocupado = false;
        }

        function ordenarPor(columna) {
            if (columna < 0) {
                estado.columna = -1;
                estado.direccion = 1;
            } else if (estado.columna === columna) {
                estado.direccion = -estado.direccion;
            } else {
                estado.columna = columna;
                estado.direccion = 1;
            }
            aplicarOrden();
            estado.pagina = 1;
            aplicarVista();
            actualizarControles();
        }

        // ---------- Buscar y paginar ----------
        const coincide = (fila) => !estado.busqueda || quitarAcentos(fila.textContent).includes(estado.busqueda);
        const MINIMO_PAGINA = 10;

        function aplicarVista() {
            const filas = Array.from(cuerpo.rows);
            const coincidentes = filas.filter(coincide);
            const total = coincidentes.length;
            const tamano = Math.max(1, estado.porPagina);
            const paginas = Math.max(1, Math.ceil(total / tamano));

            estado.pagina = Math.min(Math.max(1, estado.pagina), paginas);
            const desde = (estado.pagina - 1) * tamano;
            const enPagina = new Set(coincidentes.slice(desde, desde + tamano));
            filas.forEach((fila) => { fila.hidden = !enPagina.has(fila); });

            sinResultados.hidden = !(filas.length > 0 && total === 0);
            botonExportar.disabled = total === 0;

            // Pie: resumen y controles
            pie.hidden = total === 0;
            if (total > 0) {
                const filtrado = total !== filas.length ? ' (filtrado de ' + filas.length + ')' : '';
                resumen.textContent = total <= MINIMO_PAGINA
                    ? total + (total === 1 ? ' registro' : ' registros') + filtrado
                    : 'Mostrando ' + (desde + 1) + '-' + (desde + enPagina.size) + ' de ' + total + filtrado;
                // Una tabla con tamaño propio (data-por-pagina) que cabe en una sola página no muestra los controles
                paginacion.hidden = total <= MINIMO_PAGINA || ([25, 50, 100].includes(pedida) && paginas === 1);
                indicador.textContent = 'Página ' + estado.pagina + ' de ' + paginas;
                botonAnterior.disabled = estado.pagina <= 1;
                botonSiguiente.disabled = estado.pagina >= paginas;
            }
        }

        buscador.addEventListener('input', () => {
            estado.busqueda = quitarAcentos(buscador.value.trim());
            estado.pagina = 1;
            aplicarVista();
        });

        botonAnterior.addEventListener('click', () => { estado.pagina -= 1; aplicarVista(); });
        botonSiguiente.addEventListener('click', () => { estado.pagina += 1; aplicarVista(); });
        selectorFilas.addEventListener('change', () => {
            estado.porPagina = Number(selectorFilas.value);
            estado.pagina = 1;
            aplicarVista();
        });

        // ---------- Exportar a CSV (para Excel) ----------
        function tituloDeLaTabla() {
            let actual = contenedor;
            while (actual && actual.parentElement) {
                let previo = actual.previousElementSibling;
                while (previo) {
                    if (/^H[12]$/.test(previo.tagName)) return previo.textContent;
                    const titulo = previo.querySelector ? previo.querySelector('h1, h2') : null;
                    if (titulo) return titulo.textContent;
                    previo = previo.previousElementSibling;
                }
                actual = actual.parentElement;
                if (actual.classList && actual.classList.contains('vista')) break;
            }
            return 'tabla';
        }

        function exportarCsv() {
            const columnas = titulos()
                .map((th, i) => ({ th, i }))
                .filter(({ th }) => esOrdenable(th));
            const filas = Array.from(cuerpo.rows).filter(coincide);

            const lineas = [columnas.map(({ th }) => celdaCsv(th.textContent.trim()))]
                .concat(filas.map((fila) => columnas.map(({ i }) => celdaCsv(fila.cells[i] ? fila.cells[i].textContent.trim() : ''))))
                .map((linea) => linea.join(','));

            const blob = new Blob(['\ufeff' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
            const direccion = URL.createObjectURL(blob);
            const enlace = document.createElement('a');
            enlace.href = direccion;
            enlace.download = nombreArchivo(tituloDeLaTabla());
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
            setTimeout(() => URL.revokeObjectURL(direccion), 1000);
        }

        botonExportar.addEventListener('click', exportarCsv);

        selector.addEventListener('change', () => ordenarPor(Number(selector.value)));
        botonDireccion.addEventListener('click', () => {
            if (estado.columna >= 0) {
                estado.direccion = -estado.direccion;
                aplicarOrden();
                estado.pagina = 1;
                aplicarVista();
                actualizarControles();
            }
        });

        // ---------- Mantenerse al día cuando la tabla se vuelve a llenar ----------
        function alCambiarCuerpo() {
            if (ocupado) return;
            etiquetar();
            aplicarOrden();
            aplicarVista();
        }

        const observadorCuerpo = new MutationObserver(alCambiarCuerpo);
        observadorCuerpo.observe(cuerpo, { childList: true });

        // Proveedores y Clientes generan sus títulos de columna después
        new MutationObserver(() => {
            prepararCabecera();
            etiquetar();
            actualizarControles();
        }).observe(cabecera, { childList: true, subtree: true });

        prepararCabecera();
        etiquetar();
        actualizarControles();
        aplicarVista();
    }

    document.querySelectorAll('.tabla').forEach(iniciar);

    // Se expone para poder probar la lógica de ordenamiento
    window.OmegaTablas = { comparar, esVacio, esNumero, quitarAcentos, celdaCsv, nombreArchivo };
})();
