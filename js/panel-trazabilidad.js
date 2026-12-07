// =========================================
// TRAZABILIDAD (panel, solo administrador)
//
// Rastrea cada producto desde que LLEGA al taller (entrega de un proveedor)
// hasta que se USA con un cliente, siempre con el empleado responsable.
//
//   Consultas   -> las dos preguntas: lote -> clientes afectados, cliente -> proveedor y entrega
//   Entregas    -> CRUD de las entregas de proveedores
//   Lotes       -> CRUD de los lotes (con su existencia)
//   Movimientos -> CRUD de entradas, usos con clientes, devoluciones, mermas y ajustes
//   Inventario  -> compara el stock del inventario con la existencia de los lotes
//   Verificación-> tu cartulina contra el sistema y los requisitos del profesor, con evidencia
//   Bitácora    -> el rastro de cada alta, corrección y anulación
//
// Nada se elimina: "borrar" es ANULAR con motivo (la base de datos lo exige).
//
// Requiere: supabase.js y guard.js (cargados antes) y haber corrido sql/trazabilidad.sql.
// Cargar después de panel.js.
// =========================================
(async function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    if (!$('vista-trazabilidad') || !window.sesionLista) return;

    const perfil = await window.sesionLista;
    if (!perfil || perfil.rol !== 'admin') return; // los demás ni ven el botón

    $('menuTrazabilidad').hidden = false;

    const ZONA = 'America/Mexico_City';
    const OFFSET = '-06:00'; // México ya no usa horario de verano

    const TIPOS = {
        entrada: 'Entrada',
        uso: 'Uso con cliente',
        devolucion: 'Devolución',
        merma: 'Merma',
        ajuste: 'Ajuste'
    };

    const PESTANAS = ['consultas', 'entregas', 'lotes', 'movimientos', 'inventario', 'verificacion', 'bitacora'];

    const svg = (trazos) =>
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + trazos + '</svg>';

    const ICONOS = {
        editar: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'),
        anular: svg('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'),
        reactivar: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>'),
        mas: svg('<path d="M12 5v14M5 12h14"/>'),
        rastrear: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
        detalle: svg('<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/>')
    };

    // ---------- Datos de apoyo (listas para los formularios) ----------
    let proveedores = [];
    let empleados = [];
    let productos = [];
    let clientes = [];
    let entregas = [];
    let lotes = [];
    let movimientos = [];
    let conciliacion = [];
    let miEmpleado = null; // el empleado ligado a quien tiene la sesión (si lo hay)

    // ---------- Utilidades ----------
    const general = $('estadoTrazabilidad');

    function crear(etiqueta, clase, texto) {
        const el = document.createElement(etiqueta);
        if (clase) el.className = clase;
        if (texto !== undefined) el.textContent = texto;
        return el;
    }

    function celda(texto, clase) {
        return crear('td', clase, texto);
    }

    function etiqueta(texto, tipo, titulo) {
        const td = document.createElement('td');
        const span = crear('span', 'etiqueta-servicio ' + tipo, texto);
        if (titulo) span.title = titulo;
        td.appendChild(span);
        return td;
    }

    function botonIcono(icono, titulo, clase, alClic) {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'boton-icono ' + (clase || '');
        boton.innerHTML = ICONOS[icono]; // iconos fijos del propio código
        boton.title = titulo;
        boton.setAttribute('aria-label', titulo);
        boton.addEventListener('click', alClic);
        return boton;
    }

    function celdaAcciones(...botones) {
        const td = crear('td', 'celda-acciones');
        const caja = crear('div', 'acciones');
        caja.append(...botones);
        td.appendChild(caja);
        return td;
    }

    const nombreCompleto = (p) => ((p && p.nombre ? p.nombre : '') + ' ' + (p && p.apellidos ? p.apellidos : '')).trim();

    function textoFecha(fecha) {
        if (!fecha) return '—';
        return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
            timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric'
        });
    }

    function textoFechaHora(iso) {
        if (!iso) return '—';
        return new Date(iso).toLocaleString('es-MX', {
            timeZone: ZONA, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
        });
    }

    function hoyMX() {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(new Date());
    }

    // Valor para <input type="datetime-local"> en hora de Cuernavaca
    function ahoraLocalMX(fecha) {
        const partes = new Intl.DateTimeFormat('en-CA', {
            timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).formatToParts(fecha || new Date());
        const dato = (tipo) => partes.find((p) => p.type === tipo).value;
        return dato('year') + '-' + dato('month') + '-' + dato('day') + 'T' + dato('hour') + ':' + dato('minute');
    }

    const aIso = (valorLocal) => new Date(valorLocal + ':00' + OFFSET).toISOString();

    const formatoNumero = (n) => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 2 });

    function textoError(error) {
        if (error.code === 'P0001') return error.message; // reglas de la base de datos (ya vienen en español)
        if (error.code === '23505') return 'Ya existe un registro igual (mismo documento o mismo lote en esa entrega).';
        if (error.code === '23503') return 'Un dato relacionado ya no existe o no se puede quitar.';
        if (error.code === '23514') return 'Algún dato no cumple las reglas: revisa cantidades, cliente y motivo.';
        if (error.code === '42P01' || error.code === 'PGRST205') return 'Falta crear el módulo. Corre sql/trazabilidad.sql en Supabase.';
        if (error.code === '42501') return 'No tienes permiso para esta acción.';
        return 'No se pudo completar la acción. ' + (error.message || '');
    }

    function llenarSelect(select, opciones, valor) {
        select.replaceChildren(...opciones.map((o) => new Option(o.texto, String(o.valor))));
        select.value = valor === undefined || valor === null ? '' : String(valor);
    }

    // ---------- Catálogos ----------
    async function cargarCatalogos() {
        const [rProveedores, rEmpleados, rProductos, rClientes] = await Promise.all([
            db.from('proveedores').select('id, nombre').order('nombre', { ascending: true }),
            db.from('empleados').select('id, nombre, apellidos, activo, user_id').order('nombre', { ascending: true }),
            db.from('inventario').select('id, nombre, codigo, activo').order('nombre', { ascending: true }),
            db.from('clientes').select('id, nombre, apellidos').order('nombre', { ascending: true })
        ]);

        proveedores = rProveedores.data || [];
        empleados = rEmpleados.data || [];
        productos = rProductos.data || [];
        clientes = rClientes.data || [];
        miEmpleado = empleados.find((e) => e.user_id && e.user_id === perfil.id) || null;

        llenarSelect($('tzClienteOrigen'),
            [{ valor: '', texto: 'Selecciona un cliente' }].concat(clientes.map((c) => ({ valor: c.id, texto: nombreCompleto(c) }))), '');
    }

    const nombreProveedor = (id) => { const p = proveedores.find((x) => x.id === id); return p ? p.nombre : '—'; };
    const nombreEmpleado = (id) => { const e = empleados.find((x) => x.id === id); return e ? nombreCompleto(e) : '—'; };

    // ---------- Pestañas ----------
    let pestanaActual = 'consultas';

    function mostrarPestana(nombre) {
        pestanaActual = nombre;
        PESTANAS.forEach((p) => {
            const activa = p === nombre;
            $('tz-' + p).classList.toggle('activo', activa);
            const boton = $('tzTab-' + p);
            boton.classList.toggle('activa', activa);
            boton.setAttribute('aria-selected', String(activa));
        });
        general.textContent = '';

        if (nombre === 'entregas') cargarEntregas();
        if (nombre === 'lotes') cargarLotes();
        if (nombre === 'movimientos') cargarMovimientos();
        if (nombre === 'inventario') cargarConciliacion();
        if (nombre === 'verificacion') cargarVerificacion();
        if (nombre === 'bitacora') cargarBitacora();
    }

    PESTANAS.forEach((p) => $('tzTab-' + p).addEventListener('click', () => mostrarPestana(p)));

    // ---------- Ventana para pedir un motivo (anular / reactivar) ----------
    function pedirMotivo(titulo, texto, textoBoton, peligro) {
        return new Promise((resolver) => {
            const dialogo = $('dialogoAnular');
            $('botonConfirmarAnular').className = peligro === false ? 'boton-primario' : 'boton-peligro';
            $('tituloAnular').textContent = titulo;
            $('textoAnular').textContent = texto;
            $('botonConfirmarAnular').textContent = textoBoton;
            $('anularMotivo').value = '';
            $('errorAnular').textContent = '';
            dialogo.returnValue = '';

            const alCerrar = () => resolver(dialogo.returnValue === 'si' ? $('anularMotivo').value.trim() : null);
            dialogo.addEventListener('close', alCerrar, { once: true });
            dialogo.showModal();
        });
    }

    $('formularioAnular').addEventListener('submit', (evento) => {
        evento.preventDefault();
        const motivo = $('anularMotivo').value.trim();
        if (motivo.length < 5) {
            $('errorAnular').textContent = 'Escribe el motivo (mínimo 5 caracteres): queda en la bitácora.';
            return;
        }
        $('dialogoAnular').close('si');
    });
    $('botonCancelarAnular').addEventListener('click', () => $('dialogoAnular').close('no'));

    async function cambiarAnulado(tabla, registro, anular, descripcion, recargar) {
        const motivo = await pedirMotivo(
            anular ? 'Anular ' + descripcion : 'Reactivar ' + descripcion,
            anular
                ? 'No se elimina: el registro se conserva marcado como anulado, y el motivo queda en la bitácora.'
                : 'El registro vuelve a estar vigente, y el motivo queda en la bitácora.',
            anular ? 'Anular' : 'Reactivar',
            anular
        );
        if (!motivo) return;

        const { error } = await db.from(tabla).update({ anulado: anular, motivo_cambio: motivo }).eq('id', registro.id);
        if (error) {
            general.textContent = textoError(error);
            return;
        }
        general.textContent = (anular ? 'Anulado' : 'Reactivado') + ': ' + descripcion + '. Quedó registrado en la bitácora.';
        recargar();
    }

    // =====================================================
    // 1) CONSULTAS (las dos preguntas)
    // =====================================================
    function segundos(inicio) {
        return ((Date.now() - inicio) / 1000).toFixed(2);
    }

    function filaAfectado(r) {
        const tr = document.createElement('tr');
        if (r.anulado) tr.classList.add('deshabilitado');

        const fecha = celda(textoFechaHora(r.fecha_uso));
        fecha.setAttribute('data-orden', r.fecha_uso);
        tr.appendChild(fecha);
        tr.appendChild(celda(r.cliente));
        tr.appendChild(celda(r.telefono || '—'));
        tr.appendChild(celda(r.servicio || '—', 'celda-larga'));
        tr.appendChild(celda(r.producto));
        tr.appendChild(celda(r.codigo_lote));
        const cantidad = celda(formatoNumero(r.cantidad) + ' ' + r.unidad);
        cantidad.setAttribute('data-orden', String(r.cantidad));
        tr.appendChild(cantidad);
        tr.appendChild(celda(r.usado_por));
        tr.appendChild(etiqueta(r.anulado ? 'Anulado' : 'Vigente', r.anulado ? 'inactivo' : 'activo', r.anulado ? (r.motivo || '') : ''));
        return tr;
    }

    async function buscarAfectados(evento) {
        if (evento) evento.preventDefault();
        const codigo = $('tzLoteBuscar').value.trim();
        const estado = $('estadoAfectados');

        if (!codigo) {
            estado.textContent = 'Escribe el código del lote (o una parte).';
            return;
        }

        estado.textContent = 'Buscando...';
        const inicio = Date.now();
        const { data, error } = await db.rpc('clientes_por_lote', { p_lote: codigo });

        if (error) {
            $('cuerpoAfectados').replaceChildren();
            estado.textContent = error.code === '42883' || error.code === 'PGRST202'
                ? 'Falta crear las consultas. Corre sql/trazabilidad.sql en Supabase.'
                : textoError(error);
            return;
        }

        $('cuerpoAfectados').replaceChildren(...data.map(filaAfectado));

        const vigentes = data.filter((r) => !r.anulado);
        const distintos = new Set(vigentes.map((r) => r.cliente_id)).size;
        estado.textContent = data.length
            ? distintos + (distintos === 1 ? ' cliente afectado' : ' clientes afectados') + ' (' + vigentes.length +
              (vigentes.length === 1 ? ' uso' : ' usos') + ' vigentes' +
              (data.length > vigentes.length ? ', ' + (data.length - vigentes.length) + ' anulados' : '') + ') - ' + segundos(inicio) + ' s'
            : 'Ningún cliente tiene usos registrados con un lote que contenga "' + codigo + '". (' + segundos(inicio) + ' s)';
    }

    function filaOrigen(r) {
        const tr = document.createElement('tr');
        if (r.anulado) tr.classList.add('deshabilitado');

        const fecha = celda(textoFechaHora(r.fecha_uso));
        fecha.setAttribute('data-orden', r.fecha_uso);
        tr.appendChild(fecha);
        tr.appendChild(celda(r.servicio || '—', 'celda-larga'));
        tr.appendChild(celda(r.producto));
        tr.appendChild(celda(r.codigo_lote));
        const cad = celda(textoFecha(r.fecha_caducidad));
        if (r.fecha_caducidad) cad.setAttribute('data-orden', r.fecha_caducidad);
        tr.appendChild(cad);
        const cantidad = celda(formatoNumero(r.cantidad) + ' ' + r.unidad);
        cantidad.setAttribute('data-orden', String(r.cantidad));
        tr.appendChild(cantidad);
        tr.appendChild(celda(r.proveedor));
        const entrega = celda(r.entrega_documento + ' (' + textoFecha(r.fecha_recepcion) + ')');
        entrega.setAttribute('data-orden', r.fecha_recepcion);
        tr.appendChild(entrega);
        tr.appendChild(celda(r.recibido_por));
        tr.appendChild(celda(r.usado_por));
        tr.appendChild(etiqueta(r.anulado ? 'Anulado' : 'Vigente', r.anulado ? 'inactivo' : 'activo', r.anulado ? (r.motivo || '') : ''));
        return tr;
    }

    async function buscarOrigen(evento) {
        if (evento) evento.preventDefault();
        const id = Number($('tzClienteOrigen').value);
        const estado = $('estadoOrigen');

        if (!id) {
            estado.textContent = 'Selecciona un cliente.';
            return;
        }

        estado.textContent = 'Buscando...';
        const inicio = Date.now();
        const { data, error } = await db.rpc('origen_por_cliente', { p_cliente: id });

        if (error) {
            $('cuerpoOrigen').replaceChildren();
            estado.textContent = error.code === '42883' || error.code === 'PGRST202'
                ? 'Falta crear las consultas. Corre sql/trazabilidad.sql en Supabase.'
                : textoError(error);
            return;
        }

        $('cuerpoOrigen').replaceChildren(...data.map(filaOrigen));
        const vigentes = data.filter((r) => !r.anulado).length;
        estado.textContent = data.length
            ? vigentes + (vigentes === 1 ? ' producto usado' : ' productos usados') + ' con este cliente' +
              (data.length > vigentes ? ' (' + (data.length - vigentes) + ' anulados)' : '') + ' - ' + segundos(inicio) + ' s'
            : 'Este cliente no tiene productos o insumos usados registrados. (' + segundos(inicio) + ' s)';
    }

    $('formularioAfectados').addEventListener('submit', buscarAfectados);
    $('formularioOrigen').addEventListener('submit', buscarOrigen);

    // =====================================================
    // 2) ENTREGAS
    // =====================================================
    async function cargarEntregas() {
        const estado = $('estadoEntregas');
        estado.textContent = 'Cargando entregas...';

        const [rEntregas, rLotes] = await Promise.all([
            db.from('entregas_proveedor').select('*').order('fecha_recepcion', { ascending: false }).order('id', { ascending: false }),
            db.from('v_lotes').select('id, entrega_id, anulado')
        ]);

        if (rEntregas.error) {
            $('cuerpoEntregas').replaceChildren();
            estado.textContent = textoError(rEntregas.error);
            return;
        }

        entregas = rEntregas.data;
        const conteo = new Map();
        (rLotes.data || []).filter((l) => !l.anulado).forEach((l) => conteo.set(l.entrega_id, (conteo.get(l.entrega_id) || 0) + 1));

        $('cuerpoEntregas').replaceChildren(...entregas.map((e) => filaEntrega(e, conteo.get(e.id) || 0)));
        estado.textContent = entregas.length
            ? entregas.length + (entregas.length === 1 ? ' entrega' : ' entregas')
            : 'Aún no hay entregas. Usa "Nueva entrega" para registrar la primera.';
    }

    function filaEntrega(e, totalLotes) {
        const tr = document.createElement('tr');
        if (e.anulado) tr.classList.add('deshabilitado');

        const fecha = celda(textoFecha(e.fecha_recepcion));
        fecha.setAttribute('data-orden', e.fecha_recepcion);
        tr.appendChild(fecha);
        tr.appendChild(celda(e.documento));
        tr.appendChild(celda(nombreProveedor(e.proveedor_id)));
        tr.appendChild(celda(nombreEmpleado(e.recibido_por)));
        tr.appendChild(celda(String(totalLotes)));
        tr.appendChild(etiqueta(e.anulado ? 'Anulada' : 'Vigente', e.anulado ? 'inactivo' : 'activo'));

        tr.appendChild(celdaAcciones(
            botonIcono('mas', 'Agregar un lote a esta entrega', '', () => abrirLote(null, e.id)),
            botonIcono('editar', 'Corregir entrega', '', () => abrirEntrega(e)),
            e.anulado
                ? botonIcono('reactivar', 'Reactivar entrega', '', () => cambiarAnulado('entregas_proveedor', e, false, 'la entrega ' + e.documento, cargarEntregas))
                : botonIcono('anular', 'Anular entrega', 'peligro', () => cambiarAnulado('entregas_proveedor', e, true, 'la entrega ' + e.documento, cargarEntregas))
        ));
        return tr;
    }

    let entregaActual = null;

    function abrirEntrega(entrega) {
        entregaActual = entrega || null;
        $('formularioEntrega').reset();
        $('errorEntrega').textContent = '';
        $('tituloEntrega').textContent = entrega ? 'Corregir entrega' : 'Nueva entrega';
        $('bloqueMotivoEntrega').hidden = !entrega;
        $('entMotivo').value = '';

        llenarSelect($('entProveedor'),
            [{ valor: '', texto: 'Selecciona un proveedor' }].concat(proveedores.map((p) => ({ valor: p.id, texto: p.nombre }))),
            entrega ? entrega.proveedor_id : '');

        const activos = empleados.filter((e) => e.activo || (entrega && e.id === entrega.recibido_por));
        llenarSelect($('entRecibio'),
            [{ valor: '', texto: 'Selecciona al empleado' }].concat(activos.map((e) => ({ valor: e.id, texto: nombreCompleto(e) }))),
            entrega ? entrega.recibido_por : (miEmpleado ? miEmpleado.id : ''));

        $('entFecha').max = hoyMX();
        $('entFecha').value = entrega ? entrega.fecha_recepcion : hoyMX();
        $('entDocumento').value = entrega ? entrega.documento : '';
        $('entNotas').value = entrega && entrega.notas ? entrega.notas : '';

        $('dialogoEntrega').showModal();
        $('entDocumento').focus();
    }

    $('botonNuevaEntrega').addEventListener('click', () => abrirEntrega(null));
    $('botonCancelarEntrega').addEventListener('click', () => $('dialogoEntrega').close());

    $('formularioEntrega').addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const error = $('errorEntrega');
        error.textContent = '';

        const datos = {
            proveedor_id: Number($('entProveedor').value),
            documento: $('entDocumento').value.trim(),
            fecha_recepcion: $('entFecha').value,
            recibido_por: Number($('entRecibio').value),
            notas: $('entNotas').value.trim() || null
        };

        if (!datos.proveedor_id || !datos.documento || !datos.fecha_recepcion || !datos.recibido_por) {
            error.textContent = 'Completa proveedor, documento, fecha y el empleado que recibió.';
            return;
        }

        if (entregaActual) {
            const motivo = $('entMotivo').value.trim();
            if (motivo.length < 5) {
                error.textContent = 'Escribe el motivo de la corrección (mínimo 5 caracteres).';
                return;
            }
            datos.motivo_cambio = motivo;
        }

        $('botonGuardarEntrega').disabled = true;
        try {
            if (entregaActual) {
                const { error: e } = await db.from('entregas_proveedor').update(datos).eq('id', entregaActual.id);
                if (e) { error.textContent = textoError(e); return; }
                $('dialogoEntrega').close();
                general.textContent = 'Entrega corregida. Quedó registrado en la bitácora.';
                cargarEntregas();
            } else {
                const { data, error: e } = await db.from('entregas_proveedor').insert(datos).select('id').single();
                if (e) { error.textContent = textoError(e); return; }
                $('dialogoEntrega').close();
                general.textContent = 'Entrega registrada. Ahora agrega los lotes que llegaron en ella.';
                await cargarEntregas();
                abrirLote(null, data.id);
            }
        } catch (e) {
            error.textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            $('botonGuardarEntrega').disabled = false;
        }
    });

    // =====================================================
    // 3) LOTES
    // =====================================================
    async function cargarLotes() {
        const estado = $('estadoLotes');
        estado.textContent = 'Cargando lotes...';

        const { data, error } = await db.from('v_lotes').select('*').order('creado_en', { ascending: false });

        if (error) {
            $('cuerpoLotes').replaceChildren();
            estado.textContent = textoError(error);
            return;
        }

        lotes = data;
        $('cuerpoLotes').replaceChildren(...lotes.map(filaLote));
        estado.textContent = lotes.length
            ? lotes.length + (lotes.length === 1 ? ' lote' : ' lotes')
            : 'Aún no hay lotes. Registra una entrega y agrégale sus lotes.';
    }

    function filaLote(l) {
        const tr = document.createElement('tr');
        if (l.anulado) tr.classList.add('deshabilitado');

        tr.appendChild(celda(l.producto));
        tr.appendChild(celda(l.codigo_lote));

        const cad = celda(textoFecha(l.fecha_caducidad));
        if (l.fecha_caducidad) cad.setAttribute('data-orden', l.fecha_caducidad);
        if (l.fecha_caducidad && l.fecha_caducidad < hoyMX() && !l.anulado) cad.classList.add('stock-bajo');
        tr.appendChild(cad);

        const recibido = celda(formatoNumero(l.cantidad_recibida) + ' ' + l.unidad);
        recibido.setAttribute('data-orden', String(l.cantidad_recibida));
        tr.appendChild(recibido);

        const existencia = celda(formatoNumero(l.saldo) + ' ' + l.unidad);
        existencia.setAttribute('data-orden', String(l.saldo));
        tr.appendChild(existencia);

        tr.appendChild(celda(l.proveedor));
        tr.appendChild(celda(l.entrega_documento));
        tr.appendChild(etiqueta(l.anulado ? 'Anulado' : 'Vigente', l.anulado ? 'inactivo' : 'activo'));

        tr.appendChild(celdaAcciones(
            botonIcono('rastrear', 'Rastrear: ¿qué clientes usaron este lote?', '', () => rastrearLote(l.codigo_lote)),
            botonIcono('editar', 'Corregir lote', '', () => abrirLote(l, null)),
            l.anulado
                ? botonIcono('reactivar', 'Reactivar lote', '', () => cambiarAnulado('lotes', l, false, 'el lote ' + l.codigo_lote, cargarLotes))
                : botonIcono('anular', 'Anular lote', 'peligro', () => cambiarAnulado('lotes', l, true, 'el lote ' + l.codigo_lote, cargarLotes))
        ));
        return tr;
    }

    function rastrearLote(codigo) {
        mostrarPestana('consultas');
        $('tzLoteBuscar').value = codigo;
        buscarAfectados();
    }

    let loteActual = null;

    function abrirLote(lote, entregaId) {
        loteActual = lote || null;
        $('formularioLote').reset();
        $('errorLote').textContent = '';
        $('tituloLote').textContent = lote ? 'Corregir lote' : 'Nuevo lote';
        $('bloqueMotivoLote').hidden = !lote;
        $('loteMotivo').value = '';

        const entregasActivas = entregas.filter((e) => !e.anulado || (lote && e.id === lote.entrega_id));
        llenarSelect($('loteEntrega'),
            [{ valor: '', texto: 'Selecciona la entrega' }].concat(entregasActivas.map((e) => ({
                valor: e.id,
                texto: e.documento + ' - ' + nombreProveedor(e.proveedor_id) + ' - ' + textoFecha(e.fecha_recepcion)
            }))),
            lote ? lote.entrega_id : (entregaId || ''));

        const productosActivos = productos.filter((p) => p.activo || (lote && p.id === lote.producto_id));
        llenarSelect($('loteProducto'),
            [{ valor: '', texto: 'Selecciona el producto' }].concat(productosActivos.map((p) => ({
                valor: p.id, texto: p.nombre + (p.codigo ? ' (' + p.codigo + ')' : '')
            }))),
            lote ? lote.producto_id : '');

        $('loteCodigo').value = lote ? lote.codigo_lote : '';
        $('loteFabricacion').value = lote && lote.fecha_fabricacion ? lote.fecha_fabricacion : '';
        $('loteCaducidad').value = lote && lote.fecha_caducidad ? lote.fecha_caducidad : '';
        $('loteCantidad').value = lote ? String(lote.cantidad_recibida) : '';
        $('loteUnidad').value = lote ? lote.unidad : 'pieza';
        $('loteNotas').value = lote && lote.notas ? lote.notas : '';

        // Al corregir, la entrega, el producto y la cantidad no cambian (se anula y se captura uno nuevo)
        ['loteEntrega', 'loteProducto', 'loteCantidad'].forEach((id) => { $(id).disabled = Boolean(lote); });

        $('dialogoLote').showModal();
        $('loteCodigo').focus();
    }

    $('botonNuevoLote').addEventListener('click', async () => {
        if (!entregas.length) await cargarEntregas();
        abrirLote(null, null);
    });
    $('botonCancelarLote').addEventListener('click', () => $('dialogoLote').close());

    $('formularioLote').addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const error = $('errorLote');
        error.textContent = '';

        const codigo = $('loteCodigo').value.trim();
        const fab = $('loteFabricacion').value || null;
        const cad = $('loteCaducidad').value || null;

        if (!codigo) { error.textContent = 'Escribe el código del lote, tal como viene en el empaque.'; return; }
        if (fab && cad && cad < fab) { error.textContent = 'La caducidad no puede ser anterior a la fabricación.'; return; }

        let datos = {
            codigo_lote: codigo,
            fecha_fabricacion: fab,
            fecha_caducidad: cad,
            unidad: $('loteUnidad').value,
            notas: $('loteNotas').value.trim() || null
        };

        if (loteActual) {
            const motivo = $('loteMotivo').value.trim();
            if (motivo.length < 5) { error.textContent = 'Escribe el motivo de la corrección (mínimo 5 caracteres).'; return; }
            datos.motivo_cambio = motivo;
        } else {
            const entregaId = Number($('loteEntrega').value);
            const productoId = Number($('loteProducto').value);
            const cantidad = Number($('loteCantidad').value);
            if (!entregaId || !productoId) { error.textContent = 'Elige la entrega y el producto.'; return; }
            if (!(cantidad > 0)) { error.textContent = 'La cantidad recibida debe ser mayor a cero.'; return; }
            datos = Object.assign({ entrega_id: entregaId, producto_id: productoId, cantidad_recibida: cantidad }, datos);
        }

        $('botonGuardarLote').disabled = true;
        try {
            const respuesta = loteActual
                ? await db.from('lotes').update(datos).eq('id', loteActual.id)
                : await db.from('lotes').insert(datos);

            if (respuesta.error) { error.textContent = textoError(respuesta.error); return; }

            $('dialogoLote').close();
            general.textContent = loteActual
                ? 'Lote corregido. Quedó registrado en la bitácora.'
                : 'Lote registrado, con su entrada automática al inventario del lote.';
            if (pestanaActual === 'lotes') cargarLotes(); else if (pestanaActual === 'entregas') cargarEntregas();
        } catch (e) {
            error.textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            $('botonGuardarLote').disabled = false;
        }
    });

    // =====================================================
    // 4) MOVIMIENTOS
    // =====================================================
    async function cargarMovimientos() {
        const estado = $('estadoMovimientos');
        estado.textContent = 'Cargando movimientos...';

        const { data, error } = await db.from('v_movimientos').select('*')
            .order('fecha_hora', { ascending: false }).limit(500);

        if (error) {
            $('cuerpoMovimientos').replaceChildren();
            estado.textContent = textoError(error);
            return;
        }

        movimientos = data;
        $('cuerpoMovimientos').replaceChildren(...movimientos.map(filaMovimiento));
        estado.textContent = movimientos.length
            ? movimientos.length + (movimientos.length === 1 ? ' movimiento' : ' movimientos') + (movimientos.length === 500 ? ' (los 500 más recientes)' : '')
            : 'Aún no hay movimientos. Se crea uno de entrada por cada lote, y aquí registras los usos con clientes.';
    }

    function filaMovimiento(m) {
        const tr = document.createElement('tr');
        if (m.anulado) tr.classList.add('deshabilitado');

        const fecha = celda(textoFechaHora(m.fecha_hora));
        fecha.setAttribute('data-orden', m.fecha_hora);
        tr.appendChild(fecha);
        tr.appendChild(celda(TIPOS[m.tipo] || m.tipo));
        tr.appendChild(celda(m.producto));
        tr.appendChild(celda(m.codigo_lote));

        const cantidad = celda((m.cantidad > 0 ? '+' : '') + formatoNumero(m.cantidad));
        cantidad.setAttribute('data-orden', String(m.cantidad));
        cantidad.classList.add(m.cantidad > 0 ? 'puntos-suma' : 'puntos-resta');
        tr.appendChild(cantidad);

        tr.appendChild(celda(m.cliente || '—'));
        tr.appendChild(celda(m.servicio || '—', 'celda-larga'));
        tr.appendChild(celda(m.empleado));
        const motivo = celda(m.motivo || '—', 'celda-larga');
        if (m.motivo) motivo.title = m.motivo;
        tr.appendChild(motivo);
        tr.appendChild(etiqueta(m.anulado ? 'Anulado' : 'Vigente', m.anulado ? 'inactivo' : 'activo'));

        const acciones = [];
        if (m.tipo !== 'entrada' && !m.anulado) acciones.push(botonIcono('editar', 'Corregir movimiento', '', () => abrirMovimiento(m)));
        acciones.push(m.anulado
            ? botonIcono('reactivar', 'Reactivar movimiento', '', () => cambiarAnulado('movimientos_lote', m, false, 'el movimiento #' + m.id, cargarMovimientos))
            : botonIcono('anular', 'Anular movimiento', 'peligro', () => cambiarAnulado('movimientos_lote', m, true, 'el movimiento #' + m.id, cargarMovimientos)));
        tr.appendChild(celdaAcciones(...acciones));
        return tr;
    }

    let movimientoActual = null;

    function ajustarFormularioMovimiento() {
        const tipo = $('movTipo').value;
        const esUso = tipo === 'uso';
        const pideCliente = tipo === 'uso' || tipo === 'devolucion';

        $('bloqueSigno').hidden = tipo !== 'ajuste';
        $('bloqueClienteMov').hidden = !pideCliente;
        $('etiquetaCliente').textContent = esUso ? 'Cliente *' : 'Cliente (opcional)';
        $('etiquetaMotivoMov').textContent = esUso ? 'Motivo o nota (opcional)' : 'Motivo *';

        const lote = lotes.find((l) => String(l.id) === $('movLote').value);
        $('ayudaMovimiento').textContent = lote
            ? 'Existencia del lote: ' + formatoNumero(lote.saldo) + ' ' + lote.unidad +
              (lote.fecha_caducidad ? ' - caduca ' + textoFecha(lote.fecha_caducidad) : '')
            : '';
    }

    async function llenarCitas(clienteId, citaId) {
        if (!clienteId) {
            llenarSelect($('movCita'), [{ valor: '', texto: 'Sin servicio específico' }], '');
            return;
        }
        const { data } = await db.from('citas').select('id, fecha_hora, servicio, estado')
            .eq('cliente_id', clienteId).order('fecha_hora', { ascending: false }).limit(40);

        llenarSelect($('movCita'),
            [{ valor: '', texto: 'Sin servicio específico' }].concat((data || []).map((c) => ({
                valor: c.id, texto: textoFechaHora(c.fecha_hora) + ' - ' + c.servicio
            }))),
            citaId || '');
    }

    async function abrirMovimiento(movimiento) {
        movimientoActual = movimiento || null;
        if (!lotes.length) await cargarLotes();

        $('formularioMovimiento').reset();
        $('errorMovimiento').textContent = '';
        $('tituloMovimiento').textContent = movimiento ? 'Corregir movimiento' : 'Registrar movimiento';
        $('bloqueMotivoCambioMov').hidden = !movimiento;
        $('movMotivoCambio').value = '';

        llenarSelect($('movTipo'), [
            { valor: 'uso', texto: 'Uso con un cliente' },
            { valor: 'devolucion', texto: 'Devolución (regresa al lote)' },
            { valor: 'merma', texto: 'Merma (daño o pérdida)' },
            { valor: 'ajuste', texto: 'Ajuste de existencia' }
        ], movimiento ? movimiento.tipo : 'uso');

        const lotesVigentes = lotes.filter((l) => !l.anulado || (movimiento && l.id === movimiento.lote_id));
        llenarSelect($('movLote'),
            [{ valor: '', texto: 'Selecciona el lote' }].concat(lotesVigentes.map((l) => ({
                valor: l.id,
                texto: l.producto + ' - Lote ' + l.codigo_lote + ' (' + formatoNumero(l.saldo) + ' ' + l.unidad + ')'
            }))),
            movimiento ? movimiento.lote_id : '');

        llenarSelect($('movCliente'),
            [{ valor: '', texto: 'Selecciona el cliente' }].concat(clientes.map((c) => ({ valor: c.id, texto: nombreCompleto(c) }))),
            movimiento && movimiento.cliente_id ? movimiento.cliente_id : '');

        const activos = empleados.filter((e) => e.activo || (movimiento && e.id === movimiento.empleado_id));
        llenarSelect($('movEmpleado'),
            [{ valor: '', texto: 'Selecciona al responsable' }].concat(activos.map((e) => ({ valor: e.id, texto: nombreCompleto(e) }))),
            movimiento ? movimiento.empleado_id : (miEmpleado ? miEmpleado.id : ''));

        $('movFecha').value = ahoraLocalMX(movimiento ? new Date(movimiento.fecha_hora) : null);
        $('movSigno').value = movimiento && movimiento.tipo === 'ajuste' && movimiento.cantidad < 0 ? 'resta' : 'suma';
        $('movCantidad').value = movimiento ? String(Math.abs(movimiento.cantidad)) : '';
        $('movMotivo').value = movimiento && movimiento.motivo ? movimiento.motivo : '';

        // Al corregir, el tipo y el lote no cambian
        $('movTipo').disabled = Boolean(movimiento);
        $('movLote').disabled = Boolean(movimiento);

        await llenarCitas(movimiento ? movimiento.cliente_id : null, movimiento ? movimiento.cita_id : null);
        ajustarFormularioMovimiento();

        $('dialogoMovimiento').showModal();
        $('movCantidad').focus();
    }

    $('botonNuevoMovimiento').addEventListener('click', () => abrirMovimiento(null));
    $('botonCancelarMovimiento').addEventListener('click', () => $('dialogoMovimiento').close());
    $('movTipo').addEventListener('change', ajustarFormularioMovimiento);
    $('movLote').addEventListener('change', ajustarFormularioMovimiento);
    $('movCliente').addEventListener('change', () => llenarCitas(Number($('movCliente').value) || null, null));

    $('formularioMovimiento').addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const error = $('errorMovimiento');
        error.textContent = '';

        const tipo = $('movTipo').value;
        const loteId = Number($('movLote').value);
        const cantidadAbs = Number($('movCantidad').value);
        const empleadoId = Number($('movEmpleado').value);
        const clienteId = Number($('movCliente').value) || null;
        const motivo = $('movMotivo').value.trim();

        if (!loteId) { error.textContent = 'Elige el lote.'; return; }
        if (!(cantidadAbs > 0)) { error.textContent = 'La cantidad debe ser mayor a cero.'; return; }
        if (!empleadoId) { error.textContent = 'Elige al empleado responsable.'; return; }
        if (!$('movFecha').value) { error.textContent = 'Indica la fecha y hora.'; return; }
        if (tipo === 'uso' && !clienteId) { error.textContent = 'Un uso debe llevar el cliente al que se le aplicó.'; return; }
        if (tipo !== 'uso' && motivo.length < 3) { error.textContent = 'Escribe el motivo: es obligatorio en este tipo de movimiento.'; return; }

        let cantidad = cantidadAbs;
        if (tipo === 'uso' || tipo === 'merma') cantidad = -cantidadAbs;
        if (tipo === 'ajuste' && $('movSigno').value === 'resta') cantidad = -cantidadAbs;

        const datos = {
            cantidad: cantidad,
            cliente_id: (tipo === 'uso' || tipo === 'devolucion') ? clienteId : null,
            cita_id: (tipo === 'uso' || tipo === 'devolucion') && clienteId ? (Number($('movCita').value) || null) : null,
            empleado_id: empleadoId,
            fecha_hora: aIso($('movFecha').value),
            motivo: motivo || null
        };

        if (movimientoActual) {
            const motivoCambio = $('movMotivoCambio').value.trim();
            if (motivoCambio.length < 5) { error.textContent = 'Escribe el motivo de la corrección (mínimo 5 caracteres).'; return; }
            datos.motivo_cambio = motivoCambio;
        } else {
            datos.lote_id = loteId;
            datos.tipo = tipo;
        }

        $('botonGuardarMovimiento').disabled = true;
        try {
            const respuesta = movimientoActual
                ? await db.from('movimientos_lote').update(datos).eq('id', movimientoActual.id)
                : await db.from('movimientos_lote').insert(datos);

            if (respuesta.error) { error.textContent = textoError(respuesta.error); return; }

            $('dialogoMovimiento').close();
            general.textContent = movimientoActual
                ? 'Movimiento corregido. Quedó registrado en la bitácora.'
                : 'Movimiento registrado.';
            cargarMovimientos();
            cargarLotes();
        } catch (e) {
            error.textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            $('botonGuardarMovimiento').disabled = false;
        }
    });

    // =====================================================
    // 5) INVENTARIO CONTRA LOTES (conciliación)
    // =====================================================
    function estadoConciliacionDe(p) {
        if (p.lotes_total === 0) return { texto: 'Sin lotes', clase: 'inactivo', orden: 3 };
        if (p.lotes_caducados > 0) return { texto: 'Lote caducado', clase: 'alerta', orden: 0 };
        if (Number(p.diferencia) !== 0) return { texto: 'Difiere', clase: 'aviso', orden: 1 };
        return { texto: 'Coincide', clase: 'activo', orden: 2 };
    }

    async function cargarConciliacion() {
        const estado = $('estadoConciliacion');
        estado.textContent = 'Cargando conciliación...';

        const { data, error } = await db.from('v_conciliacion').select('*').order('nombre', { ascending: true });

        if (error) {
            $('cuerpoConciliacion').replaceChildren();
            estado.textContent = error.code === '42P01' || error.code === 'PGRST205'
                ? 'Falta crear la conciliación. Corre sql/trazabilidad-inventario.sql en Supabase.'
                : textoError(error);
            return;
        }

        conciliacion = data;
        $('cuerpoConciliacion').replaceChildren(...data.map(filaConciliacion));

        const conLotes = data.filter((p) => p.lotes_total > 0);
        const difieren = conLotes.filter((p) => Number(p.diferencia) !== 0).length;
        const caducados = conLotes.filter((p) => p.lotes_caducados > 0).length;
        estado.textContent = conLotes.length
            ? conLotes.length + (conLotes.length === 1 ? ' producto con lotes' : ' productos con lotes') +
              ' - ' + difieren + (difieren === 1 ? ' con diferencia' : ' con diferencias') +
              ' - ' + caducados + (caducados === 1 ? ' con lote caducado' : ' con lotes caducados')
            : 'Todavía no hay productos con lotes. Registra una entrega y agrégale sus lotes.';
    }

    function filaConciliacion(p) {
        const tr = document.createElement('tr');
        if (!p.activo) tr.classList.add('deshabilitado');
        const estado = estadoConciliacionDe(p);

        tr.appendChild(celda(p.nombre));
        tr.appendChild(celda(p.codigo || '—'));

        const stock = celda(String(p.stock));
        stock.setAttribute('data-orden', String(p.stock));
        tr.appendChild(stock);

        const enLotes = celda(p.lotes_total === 0 ? '—' : formatoNumero(p.existencia_lotes) + (p.unidad ? ' ' + p.unidad : ''));
        enLotes.setAttribute('data-orden', String(p.existencia_lotes));
        tr.appendChild(enLotes);

        const dif = celda(p.lotes_total === 0 ? '—' : (p.diferencia > 0 ? '+' : '') + formatoNumero(p.diferencia));
        dif.setAttribute('data-orden', String(p.diferencia));
        if (p.lotes_total > 0 && Number(p.diferencia) !== 0) dif.classList.add(p.diferencia > 0 ? 'puntos-suma' : 'puntos-resta');
        tr.appendChild(dif);

        const cad = celda(textoFecha(p.proxima_caducidad));
        if (p.proxima_caducidad) cad.setAttribute('data-orden', p.proxima_caducidad);
        tr.appendChild(cad);

        tr.appendChild(etiqueta(estado.texto, estado.clase));

        const acciones = [];
        if (p.lotes_total > 0) acciones.push(botonIcono('rastrear', 'Ver los lotes de este producto', '', () => verLotesDe(p.nombre)));
        if (p.lotes_total > 0 && p.activo && Number(p.diferencia) !== 0) {
            acciones.push(botonIcono('reactivar', 'Igualar el inventario a la existencia en lotes', '', () => igualarInventario(p)));
        }
        tr.appendChild(celdaAcciones(...acciones));
        return tr;
    }

    async function verLotesDe(nombre) {
        mostrarPestana('lotes');
        await cargarLotes();
        const buscador = $('tz-lotes').querySelector('.tabla-buscador');
        if (buscador) {
            buscador.value = nombre;
            buscador.dispatchEvent(new Event('input'));
        }
    }

    async function igualarInventario(p) {
        const nuevo = Math.max(Math.floor(Number(p.existencia_lotes)), 0);
        const motivo = await pedirMotivo(
            'Igualar el inventario',
            p.nombre + ': el stock cambiará de ' + p.stock + ' a ' + nuevo + ' (la existencia en lotes). Queda en la bitácora.',
            'Igualar',
            false
        );
        if (!motivo) return;

        const { error } = await db.rpc('igualar_stock_con_lotes', { p_producto: p.id, p_motivo: motivo });
        if (error) {
            general.textContent = textoError(error);
            return;
        }
        general.textContent = 'Inventario igualado: ' + p.nombre + ' ahora tiene stock ' + nuevo + '. Quedó registrado en la bitácora.';
        cargarConciliacion();
    }

    // =====================================================
    // 6) VERIFICACIÓN: tu cartulina contra el sistema + requisitos del profesor
    // =====================================================

    // Lo que dice tu cartulina y tu nota de entrega. Si cambias algo en tu trabajo, cámbialo aquí.
    const CARTULINA = {
        proveedor: 'Distribuidora MIA',
        rfc: 'DMI180306614',
        documento: '40231',
        fecha: '2026-12-01',
        codigoProducto: 'ENAC03',
        producto: 'i-Ride Special 20W-50',
        precio: 188,
        empleado: 'Juan Eduardo Ocampo Castillo',
        cliente: 'Carlos Alberto Mendoza Ríos',
        telefono: '777 342 8910',
        lote: '',          // el código de lote que copiaste del empaque (vacío = cualquiera)
        cantidad: 1,
        unidad: 'litro'
    };

    const norm = (t) => String(t === null || t === undefined ? '' : t)
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const contiene = (texto, buscado) => norm(texto).includes(norm(buscado));
    const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
    const diaLocal = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    const diaCorto = (f) => (f ? f.slice(8, 10) + '-' + f.slice(5, 7) + '-' + f.slice(0, 4) : '—');

    async function evaluarCartulina(d) {
        const C = CARTULINA;
        const filas = [];
        const punto = (concepto, esperado, sistema, estado, accion) => filas.push({ concepto, esperado, sistema, estado, accion });
        const nombreEmp = (id) => { const e = d.empleados.find((x) => x.id === id); return e ? nombreCompleto(e) : ''; };

        const prov = d.proveedores.find((p) => contiene(p.nombre, C.proveedor));
        punto('Proveedor', C.proveedor, prov ? prov.nombre : '—', prov ? 'ok' : 'falta', 'Proveedores > Nuevo: registra a ' + C.proveedor);

        const rfcOk = prov && norm(prov.rfc).replace(/ /g, '') === norm(C.rfc).replace(/ /g, '');
        punto('RFC del proveedor', C.rfc, prov ? (prov.rfc || 'sin RFC') : '—', !prov ? 'falta' : (rfcOk ? 'ok' : 'difiere'), 'Proveedores > Modificar: pon el RFC ' + C.rfc);

        const prod = d.inventario.find((i) => contiene(i.codigo, C.codigoProducto) || contiene(i.nombre, C.producto));
        punto('Producto en inventario', C.codigoProducto + ' ' + C.producto, prod ? prod.nombre + ' (' + (prod.codigo || 'sin código') + ')' : '—', prod ? 'ok' : 'falta', 'Inventario > Nuevo: registra el aceite');

        punto('Precio del producto', '$' + C.precio.toFixed(2), prod ? '$' + Number(prod.precio).toFixed(2) : '—',
            !prod ? 'falta' : (Number(prod.precio) === C.precio ? 'ok' : 'difiere'), 'Inventario > Modificar: precio $' + C.precio);

        punto('Producto ligado a su proveedor', C.proveedor, prod && prov ? (prod.proveedor_id === prov.id ? prov.nombre : 'otro proveedor') : '—',
            !prod || !prov ? 'falta' : (prod.proveedor_id === prov.id ? 'ok' : 'difiere'), 'Inventario > Modificar: elige a ' + C.proveedor + ' como proveedor');

        const ent = d.entregas.find((e) => !e.anulado && contiene(e.documento, C.documento) && (!prov || e.proveedor_id === prov.id));
        punto('Nota de entrega', '#' + C.documento, ent ? '#' + ent.documento : '—', ent ? 'ok' : 'falta', 'Entregas > Nueva entrega: documento ' + C.documento);

        punto('Fecha de la nota', diaCorto(C.fecha), ent ? diaCorto(ent.fecha_recepcion) : '—',
            !ent ? 'falta' : (ent.fecha_recepcion === C.fecha ? 'ok' : 'difiere'), 'Entregas > Corregir: fecha ' + diaCorto(C.fecha));

        const recibio = ent ? nombreEmp(ent.recibido_por) : '';
        punto('Quién recibió', C.empleado, recibio || '—', !ent ? 'falta' : (contiene(recibio, C.empleado) ? 'ok' : 'difiere'), 'Entregas > Corregir: elige a ' + C.empleado);

        const lote = d.lotes.find((l) => !l.anulado && ent && l.entrega_id === ent.id && prod && l.producto_id === prod.id);
        const loteDifiere = lote && C.lote && norm(lote.codigo_lote) !== norm(C.lote);
        punto('Lote del producto', C.lote || 'el que copiaste del empaque', lote ? 'Lote ' + lote.codigo_lote : '—',
            !lote ? 'falta' : (loteDifiere ? 'difiere' : 'ok'), 'Entregas > Agregar lote: código tal como viene en el empaque');

        punto('Cantidad del lote', C.cantidad + ' ' + C.unidad, lote ? formatoNumero(lote.cantidad_recibida) + ' ' + lote.unidad : '—',
            !lote ? 'falta' : (Number(lote.cantidad_recibida) === C.cantidad && norm(lote.unidad) === norm(C.unidad) ? 'ok' : 'difiere'),
            'Lotes > Anular y registrar de nuevo con la cantidad correcta');

        const cli = d.clientes.find((c) => contiene(((c.nombre || '') + ' ' + (c.apellidos || '')), C.cliente));
        punto('Cliente', C.cliente, cli ? nombreCompleto(cli) : '—', cli ? 'ok' : 'falta', 'Clientes > Nuevo: registra a ' + C.cliente + ' (se crea su cuenta)');

        punto('Teléfono del cliente', C.telefono, cli ? (cli.telefono || 'sin teléfono') : '—',
            !cli ? 'falta' : (soloDigitos(cli.telefono) === soloDigitos(C.telefono) ? 'ok' : 'difiere'), 'Clientes > Modificar: teléfono ' + C.telefono);

        const cita = d.citas.find((c) => cli && c.cliente_id === cli.id && c.estado !== 'cancelada' && diaLocal(c.fecha_hora) === C.fecha);
        punto('Orden de servicio', 'Servicio del ' + diaCorto(C.fecha), cita ? cita.servicio + ' (' + cita.estado + ')' : '—', cita ? 'ok' : 'falta',
            'Citas > Nueva cita > marca "Registrar un servicio que ya se realizó" con fecha ' + diaCorto(C.fecha));

        const uso = d.movimientos.find((m) => !m.anulado && m.tipo === 'uso' && lote && m.lote_id === lote.id && cli && m.cliente_id === cli.id);
        punto('Uso del lote con el cliente', 'Consumo del producto', uso ? formatoNumero(Math.abs(uso.cantidad)) + ' ' + (lote ? lote.unidad : '') + ' el ' + diaCorto(diaLocal(uso.fecha_hora)) : '—',
            uso ? 'ok' : 'falta', 'Movimientos > Registrar movimiento > Uso con un cliente');

        punto('Quién lo aplicó', C.empleado, uso ? (uso.empleado || '—') : '—', !uso ? 'falta' : (contiene(uso.empleado, C.empleado) ? 'ok' : 'difiere'),
            'Movimientos > Corregir: elige a ' + C.empleado + ' como responsable');

        punto('Uso ligado a la orden de servicio', 'Orden del ' + diaCorto(C.fecha), uso && cita ? (uso.cita_id === cita.id ? 'ligado' : 'sin ligar') : '—',
            !uso || !cita ? 'falta' : (uso.cita_id === cita.id ? 'ok' : 'difiere'), 'Movimientos > Corregir: elige la orden de servicio del cliente');

        // Las dos preguntas con tus datos
        let q1 = '—'; let e1 = 'falta';
        if (lote && uso) {
            const { data } = await db.rpc('clientes_por_lote', { p_lote: lote.codigo_lote });
            const fila = (data || []).find((f) => !f.anulado && cli && f.cliente_id === cli.id);
            q1 = fila ? 'Responde: ' + fila.cliente : 'No aparece el cliente';
            e1 = fila ? 'ok' : 'difiere';
        }
        punto('Pregunta 1: clientes afectados por el lote', 'Aparece ' + C.cliente, q1, e1, 'Primero captura el uso del lote con el cliente');

        let q2 = '—'; let e2 = 'falta';
        if (cli && uso) {
            const { data } = await db.rpc('origen_por_cliente', { p_cliente: cli.id });
            const fila = (data || []).find((f) => !f.anulado && contiene(f.entrega_documento, C.documento) && contiene(f.proveedor, C.proveedor));
            q2 = fila ? 'Responde: ' + fila.proveedor + ', entrega ' + fila.entrega_documento : 'No aparece la entrega';
            e2 = fila ? 'ok' : 'difiere';
        }
        punto('Pregunta 2: proveedor y entrega del cliente', C.proveedor + ', nota ' + C.documento, q2, e2, 'Primero captura el uso del lote con el cliente');

        return filas;
    }

    const ETIQUETA_CARTULINA = { ok: ['Coincide', 'activo'], falta: ['Falta', 'alerta'], difiere: ['Difiere', 'aviso'] };

    function pintarCartulina(filas) {
        $('cuerpoCartulina').replaceChildren(...filas.map((f) => {
            const tr = document.createElement('tr');
            tr.appendChild(celda(f.concepto));
            tr.appendChild(celda(f.esperado, 'celda-texto'));
            tr.appendChild(celda(f.sistema, 'celda-texto'));
            const [texto, clase] = ETIQUETA_CARTULINA[f.estado];
            tr.appendChild(etiqueta(texto, clase));
            tr.appendChild(celda(f.estado === 'ok' ? '—' : f.accion, 'celda-texto'));
            return tr;
        }));

        const ok = filas.filter((f) => f.estado === 'ok').length;
        $('estadoCartulina').textContent = ok + ' de ' + filas.length + ' puntos de tu cartulina coinciden con el sistema';

        const siguiente = filas.find((f) => f.estado !== 'ok');
        const caja = $('tzSiguientePaso');
        caja.hidden = false;
        caja.replaceChildren();
        if (siguiente) {
            caja.appendChild(crear('strong', '', 'Siguiente paso: '));
            caja.append(siguiente.concepto + ' - ' + siguiente.accion + '.');
            caja.classList.remove('completo');
        } else {
            caja.appendChild(crear('strong', '', 'Todo coincide. '));
            caja.append('Tu cartulina está reproducida en el sistema y las dos preguntas responden.');
            caja.classList.add('completo');
        }
    }

    const CLASE_REQUISITO = { OK: 'activo', PENDIENTE: 'aviso', FALLO: 'alerta' };

    async function cargarRequisitos() {
        const estado = $('estadoRequisitos');
        estado.textContent = 'Comprobando los requisitos en tu base de datos...';

        const { data, error } = await db.rpc('verificar_trazabilidad');
        if (error) {
            $('cuerpoRequisitos').replaceChildren();
            estado.textContent = error.code === '42883' || error.code === 'PGRST202'
                ? 'Falta crear la verificación. Corre sql/trazabilidad-verificacion.sql en Supabase.'
                : textoError(error);
            return;
        }

        $('cuerpoRequisitos').replaceChildren(...(data || []).map((r) => {
            const tr = document.createElement('tr');
            tr.appendChild(celda(r.requisito, 'celda-texto'));
            tr.appendChild(celda(r.comprobacion, 'celda-texto'));
            tr.appendChild(etiqueta(r.resultado, CLASE_REQUISITO[r.resultado] || 'inactivo'));
            tr.appendChild(celda(r.evidencia || '—', 'celda-texto'));
            return tr;
        }));

        const cuenta = (valor) => (data || []).filter((r) => r.resultado === valor).length;
        estado.textContent = cuenta('OK') + ' correctas, ' + cuenta('PENDIENTE') + ' pendientes de capturar datos, ' + cuenta('FALLO') + ' con fallo';
    }

    async function cargarVerificacion() {
        const estado = $('estadoVerificacion');
        const boton = $('botonVerificar');
        boton.disabled = true;
        estado.textContent = 'Verificando...';

        try {
            const [rProv, rInv, rEnt, rLotes, rMov, rCli, rCitas, rEmp] = await Promise.all([
                db.from('proveedores').select('id, nombre, rfc'),
                db.from('inventario').select('id, codigo, nombre, precio, proveedor_id'),
                db.from('entregas_proveedor').select('*'),
                db.from('v_lotes').select('*'),
                db.from('v_movimientos').select('*'),
                db.from('clientes').select('id, nombre, apellidos, telefono'),
                db.from('citas').select('id, cliente_id, fecha_hora, servicio, estado'),
                db.from('empleados').select('id, nombre, apellidos')
            ]);

            const tablaFaltante = [rEnt, rLotes, rMov].find((r) => r.error);
            if (tablaFaltante) {
                $('cuerpoCartulina').replaceChildren();
                $('tzSiguientePaso').hidden = true;
                estado.textContent = textoError(tablaFaltante.error);
                await cargarRequisitos();
                return;
            }

            const filas = await evaluarCartulina({
                proveedores: rProv.data || [], inventario: rInv.data || [], entregas: rEnt.data || [], lotes: rLotes.data || [],
                movimientos: rMov.data || [], clientes: rCli.data || [], citas: rCitas.data || [], empleados: rEmp.data || []
            });
            pintarCartulina(filas);
            await cargarRequisitos();
            estado.textContent = 'Verificado a las ' + new Date().toLocaleTimeString('es-MX', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false }) + '.';
        } catch (e) {
            estado.textContent = 'No se pudo completar la verificación. Revisa tu conexión e inténtalo de nuevo.';
        } finally {
            boton.disabled = false;
        }
    }

    $('botonVerificar').addEventListener('click', cargarVerificacion);

    // =====================================================
    // 7) BITÁCORA
    // =====================================================
    const NOMBRE_TABLA = {
        entregas_proveedor: 'Entrega',
        lotes: 'Lote',
        movimientos_lote: 'Movimiento',
        inventario: 'Inventario'
    };

    const NOMBRE_ACCION = { crear: 'Alta', corregir: 'Corrección', anular: 'Anulación', reactivar: 'Reactivación' };

    let usuarios = new Map();

    async function cargarBitacora() {
        const estado = $('estadoBitacora');
        estado.textContent = 'Cargando bitácora...';

        const [rBitacora, rPerfiles] = await Promise.all([
            db.from('bitacora_trazabilidad').select('*').order('fecha', { ascending: false }).order('id', { ascending: false }).limit(300),
            db.from('perfiles').select('id, nombre')
        ]);

        if (rBitacora.error) {
            $('cuerpoBitacora').replaceChildren();
            estado.textContent = textoError(rBitacora.error);
            return;
        }

        usuarios = new Map((rPerfiles.data || []).map((p) => [p.id, p.nombre]));
        $('cuerpoBitacora').replaceChildren(...rBitacora.data.map(filaBitacora));
        estado.textContent = rBitacora.data.length
            ? rBitacora.data.length + (rBitacora.data.length === 1 ? ' registro' : ' registros') + ' en la bitácora' +
              (rBitacora.data.length === 300 ? ' (los 300 más recientes)' : '') + '. No se pueden editar ni borrar.'
            : 'La bitácora está vacía: aquí aparecerá cada alta, corrección y anulación.';
    }

    function filaBitacora(b) {
        const tr = document.createElement('tr');

        const fecha = celda(textoFechaHora(b.fecha));
        fecha.setAttribute('data-orden', b.fecha);
        tr.appendChild(fecha);
        tr.appendChild(celda(NOMBRE_TABLA[b.tabla] || b.tabla));
        tr.appendChild(celda('#' + b.registro_id));
        tr.appendChild(etiqueta(NOMBRE_ACCION[b.accion] || b.accion, b.accion === 'anular' ? 'inactivo' : 'activo'));
        const motivo = celda(b.motivo || '—', 'celda-larga');
        if (b.motivo) motivo.title = b.motivo;
        tr.appendChild(motivo);
        tr.appendChild(celda(usuarios.get(b.usuario) || '—'));
        tr.appendChild(celdaAcciones(botonIcono('detalle', 'Ver qué cambió', '', () => verDetalle(b))));
        return tr;
    }

    const IGNORAR = new Set(['actualizado_en', 'motivo_cambio', 'creado_en', 'creado_por']);

    function valorTexto(v) {
        if (v === null || v === undefined || v === '') return '(vacío)';
        if (typeof v === 'boolean') return v ? 'sí' : 'no';
        return String(v);
    }

    function verDetalle(b) {
        $('tituloBitacora').textContent = (NOMBRE_ACCION[b.accion] || b.accion) + ' - ' +
            (NOMBRE_TABLA[b.tabla] || b.tabla) + ' #' + b.registro_id;

        const lista = $('listaBitacora');
        const lineas = [];
        const antes = b.antes || {};
        const despues = b.despues || {};
        const llaves = Object.keys(Object.assign({}, antes, despues)).filter((k) => !IGNORAR.has(k));

        if (b.accion === 'crear') {
            llaves.forEach((k) => lineas.push([k, null, despues[k]]));
        } else {
            llaves.filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(despues[k]))
                .forEach((k) => lineas.push([k, antes[k], despues[k]]));
        }

        const items = lineas.map(([campo, ant, desp]) => {
            const li = document.createElement('li');
            li.appendChild(crear('strong', '', campo.replace(/_/g, ' ') + ': '));
            li.append(b.accion === 'crear' ? valorTexto(desp) : valorTexto(ant) + '  →  ' + valorTexto(desp));
            return li;
        });
        lista.replaceChildren(...(items.length ? items : [crear('li', '', 'Sin cambios en los datos.')]));

        $('motivoBitacora').textContent = b.motivo ? 'Motivo: ' + b.motivo : 'Sin motivo registrado (alta automática).';
        $('dialogoBitacora').showModal();
    }

    $('botonCerrarBitacora').addEventListener('click', () => $('dialogoBitacora').close());

    // =====================================================
    // AL ABRIR LA SECCIÓN
    // =====================================================
    async function abrir() {
        await cargarCatalogos();
        mostrarPestana(pestanaActual);
    }

    document.querySelectorAll('[data-vista="trazabilidad"]').forEach((elemento) => {
        elemento.addEventListener('click', abrir);
    });
})();
