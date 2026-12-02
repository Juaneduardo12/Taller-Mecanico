// =========================================
// CRON JOB: CIERRE DIARIO DE LAS 7:00 PM (panel, solo administrador)
//
// - Muestra si el cron está activo, su última ejecución y la próxima.
// - "Ejecutar ahora" corre el cierre en el momento; "Pausar" lo detiene.
// - Lista los recordatorios de citas listos para enviar por WhatsApp.
// - Muestra el registro de los últimos cierres.
//
// Requiere: supabase.js y guard.js (cargados antes) y haber corrido
// sql/cierre-diario.sql y sql/cron-programar.sql.
// Cargar después de panel.js.
// =========================================
(async function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    if (!$('vista-cron') || !window.sesionLista) return;

    const perfil = await window.sesionLista;
    if (!perfil || perfil.rol !== 'admin') return; // los demás ni ven el botón

    $('menuCron').hidden = false;

    // ===== PROGRAMACIÓN (la hora real está en sql/cron-programar.sql) =====
    const HORA_CIERRE = 19;                 // 7:00 pm
    const ZONA = 'America/Mexico_City';
    const OFFSET = '-06:00';                // México ya no usa horario de verano

    // ---------- Elementos ----------
    const mensaje = $('estadoCron');
    const insigniaEstado = $('cronEstado');
    const botonPausar = $('botonPausarCron');
    const botonEjecutar = $('botonEjecutarCierre');
    const cuerpoCierres = $('cuerpoCierres');
    const cuerpoRecordatorios = $('cuerpoRecordatorios');
    const estadoCierres = $('estadoCierres');
    const estadoRecordatorios = $('estadoRecordatorios');
    const dialogo = $('dialogoConfirmarCron');

    let cronActivo = false;
    let cronExiste = false;
    let temporizador = null;

    const svg = (trazos) =>
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + trazos + '</svg>';

    const ICONOS = {
        whatsapp: svg('<path d="M21 12a9 9 0 0 1-13.4 7.8L3 21l1.3-4.4A9 9 0 1 1 21 12z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 .7a4 4 0 0 1-1.9-1.9l.7-1-1-2z"/>'),
        copiar: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
        enviado: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>')
    };

    // ---------- Utilidades ----------
    const hoyMX = () => new Intl.DateTimeFormat('en-CA', {
        timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());

    function sumarDias(fecha, dias) {
        const d = new Date(fecha + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + dias);
        return d.toISOString().slice(0, 10);
    }

    function textoFechaHora(iso) {
        return new Date(iso).toLocaleString('es-MX', {
            timeZone: ZONA, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
        });
    }

    function textoFecha(fecha) {
        return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
            timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short'
        });
    }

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

    function textoErrorRpc(error) {
        if (error.code === '42883' || error.code === 'PGRST202') {
            return 'Falta crear las funciones del cierre. Corre sql/cierre-diario.sql en Supabase.';
        }
        if (error.code === 'P0001') return error.message;
        return 'No se pudo completar la acción. ' + (error.message || '');
    }

    function confirmar(titulo, texto, textoBoton) {
        return new Promise((resolver) => {
            $('tituloConfirmarCron').textContent = titulo;
            $('textoConfirmarCron').textContent = texto;
            $('botonConfirmarCron').textContent = textoBoton;
            dialogo.returnValue = '';
            dialogo.addEventListener('close', () => resolver(dialogo.returnValue === 'si'), { once: true });
            dialogo.showModal();
        });
    }

    // ---------- Próxima ejecución ----------
    function proximaEjecucion() {
        const hoy = hoyMX();
        const hora = String(HORA_CIERRE).padStart(2, '0');
        let objetivo = new Date(hoy + 'T' + hora + ':00:00' + OFFSET);
        let cuando = 'hoy';
        if (objetivo.getTime() <= Date.now()) {
            objetivo = new Date(sumarDias(hoy, 1) + 'T' + hora + ':00:00' + OFFSET);
            cuando = 'mañana';
        }
        return { objetivo, cuando };
    }

    function pintarProxima() {
        const { objetivo, cuando } = proximaEjecucion();
        const faltan = Math.max(0, Math.round((objetivo.getTime() - Date.now()) / 60000));
        const horas = Math.floor(faltan / 60);
        const minutos = faltan % 60;
        const cuenta = horas > 0 ? horas + ' h ' + minutos + ' min' : minutos + ' min';
        $('cronProxima').textContent = cuando + ' a las 7:00 pm (en ' + cuenta + ')';
    }

    // ---------- Estado del cron ----------
    async function cargarEstado() {
        const { data, error } = await db.rpc('estado_cron');

        if (error) {
            insigniaEstado.textContent = 'Sin datos';
            insigniaEstado.className = 'etiqueta-servicio inactivo';
            mensaje.textContent = textoErrorRpc(error);
            botonPausar.disabled = true;
            return;
        }

        const fila = (data && data[0]) || { existe: false };
        cronExiste = Boolean(fila.existe);
        cronActivo = Boolean(fila.activo);

        if (!cronExiste) {
            insigniaEstado.textContent = 'No programado';
            insigniaEstado.className = 'etiqueta-servicio inactivo';
            $('cronProgramacion').textContent = 'Sin programar';
            $('cronUltima').textContent = '—';
            mensaje.textContent = 'El cron todavía no está programado. Corre sql/cron-programar.sql en Supabase (y activa pg_cron si te lo pide).';
            botonPausar.disabled = true;
            botonPausar.textContent = 'Pausar cron';
            return;
        }

        insigniaEstado.textContent = cronActivo ? 'Activo' : 'Pausado';
        insigniaEstado.className = 'etiqueta-servicio ' + (cronActivo ? 'activo' : 'inactivo');
        $('cronProgramacion').textContent = 'Diario - 7:00 pm (' + fila.programacion + ' en hora UTC)';
        $('cronUltima').textContent = fila.ultima_ejecucion
            ? textoFechaHora(fila.ultima_ejecucion) + ' - ' + (fila.ultimo_estado === 'succeeded' ? 'correcta' : (fila.ultimo_estado || 'sin estado'))
            : 'Aún no se ha ejecutado';

        botonPausar.disabled = false;
        botonPausar.textContent = cronActivo ? 'Pausar cron' : 'Reactivar cron';
        mensaje.textContent = cronActivo
            ? 'El cierre se ejecuta solo todos los días a las 7:00 pm.'
            : 'El cron está pausado: no se ejecutará hasta que lo reactives.';
    }

    // ---------- Cierres ----------
    function filaCierre(c) {
        const tr = document.createElement('tr');

        const fecha = celda(textoFecha(c.fecha));
        fecha.setAttribute('data-orden', c.fecha);
        tr.appendChild(fecha);

        const ejecucion = celda(textoFechaHora(c.ejecutado_en));
        ejecucion.setAttribute('data-orden', c.ejecutado_en);
        tr.appendChild(ejecucion);

        tr.appendChild(etiqueta(c.origen === 'manual' ? 'Manual' : 'Programado', c.origen === 'manual' ? 'inactivo' : 'activo'));
        tr.appendChild(celda(String(c.citas_total)));
        tr.appendChild(celda(String(c.citas_completadas)));
        tr.appendChild(celda(String(c.citas_canceladas)));
        tr.appendChild(celda(String(c.citas_pendientes)));
        tr.appendChild(celda(String(c.historial_generado)));
        tr.appendChild(celda(String(c.puntos_otorgados)));
        tr.appendChild(celda(String(c.recordatorios)));
        tr.appendChild(etiqueta(c.estado === 'ok' ? 'Correcto' : 'Error', c.estado === 'ok' ? 'activo' : 'inactivo', c.mensaje || ''));

        return tr;
    }

    async function cargarCierres() {
        const { data, error } = await db
            .from('cierres_diarios')
            .select('*')
            .order('ejecutado_en', { ascending: false })
            .limit(30);

        if (error) {
            cuerpoCierres.replaceChildren();
            estadoCierres.textContent = 'No se pudo cargar el registro de cierres. Corre sql/cierre-diario.sql.';
            return;
        }

        cuerpoCierres.replaceChildren(...data.map(filaCierre));
        estadoCierres.textContent = data.length
            ? (data.length === 1 ? 'Último cierre' : 'Últimos ' + data.length + ' cierres')
            : 'Todavía no hay cierres. Usa "Ejecutar ahora" para hacer el primero.';
    }

    // ---------- Recordatorios ----------
    function enlaceWhatsApp(telefono, texto) {
        const digitos = String(telefono || '').replace(/\D/g, '');
        let numero = null;
        if (digitos.length === 10) numero = '52' + digitos;
        else if (digitos.length === 12 && digitos.startsWith('52')) numero = digitos;
        else if (digitos.length === 13 && digitos.startsWith('521')) numero = '52' + digitos.slice(3);
        return numero ? 'https://wa.me/' + numero + '?text=' + encodeURIComponent(texto) : null;
    }

    async function copiar(texto) {
        try {
            await navigator.clipboard.writeText(texto);
            return true;
        } catch (e) {
            const area = document.createElement('textarea');
            area.value = texto;
            document.body.appendChild(area);
            area.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
            area.remove();
            return ok;
        }
    }

    async function marcarEnviado(recordatorio) {
        const { error } = await db
            .from('recordatorios')
            .update({ enviado: true, enviado_en: new Date().toISOString() })
            .eq('id', recordatorio.id);
        if (error) {
            estadoRecordatorios.textContent = textoErrorRpc(error);
            return;
        }
        cargarRecordatorios();
    }

    function botonAccion(icono, titulo, alClic) {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'boton-icono';
        boton.innerHTML = ICONOS[icono]; // iconos fijos del propio código
        boton.title = titulo;
        boton.setAttribute('aria-label', titulo);
        boton.addEventListener('click', alClic);
        return boton;
    }

    function filaRecordatorio(r, clientes) {
        const tr = document.createElement('tr');
        if (r.enviado) tr.classList.add('deshabilitado');

        const fecha = celda(textoFecha(r.fecha_cita));
        fecha.setAttribute('data-orden', r.fecha_cita);
        tr.appendChild(fecha);

        tr.appendChild(celda(String(r.hora_cita).slice(0, 5)));

        const cliente = clientes.get(r.cliente_id);
        tr.appendChild(celda(cliente || '—'));
        tr.appendChild(celda(r.telefono || '—'));

        const texto = celda(r.mensaje, 'celda-larga');
        texto.title = r.mensaje;
        tr.appendChild(texto);

        tr.appendChild(etiqueta(r.enviado ? 'Enviado' : 'Pendiente', r.enviado ? 'activo' : 'inactivo'));

        const celdaAcciones = crear('td', 'celda-acciones');
        const acciones = crear('div', 'acciones');

        const enlace = enlaceWhatsApp(r.telefono, r.mensaje);
        if (enlace) {
            const a = document.createElement('a');
            a.href = enlace;
            a.target = '_blank';
            a.rel = 'noopener';
            a.className = 'boton-icono';
            a.innerHTML = ICONOS.whatsapp; // icono fijo del propio código
            a.title = 'Abrir WhatsApp con el mensaje';
            a.setAttribute('aria-label', 'Abrir WhatsApp con el mensaje');
            acciones.appendChild(a);
        }

        acciones.appendChild(botonAccion('copiar', 'Copiar mensaje', async () => {
            estadoRecordatorios.textContent = (await copiar(r.mensaje)) ? 'Mensaje copiado.' : 'No se pudo copiar el mensaje.';
        }));

        if (!r.enviado) acciones.appendChild(botonAccion('enviado', 'Marcar como enviado', () => marcarEnviado(r)));

        celdaAcciones.appendChild(acciones);
        tr.appendChild(celdaAcciones);
        return tr;
    }

    async function cargarRecordatorios() {
        const [respuesta, respuestaClientes] = await Promise.all([
            db.from('recordatorios').select('*').gte('fecha_cita', hoyMX())
                .order('fecha_cita', { ascending: true }).order('hora_cita', { ascending: true }),
            db.from('clientes').select('id, nombre, apellidos')
        ]);

        if (respuesta.error) {
            cuerpoRecordatorios.replaceChildren();
            estadoRecordatorios.textContent = 'No se pudieron cargar los recordatorios. Corre sql/cierre-diario.sql.';
            return;
        }

        const clientes = new Map((respuestaClientes.data || []).map((c) => [c.id, ((c.nombre || '') + ' ' + (c.apellidos || '')).trim()]));
        cuerpoRecordatorios.replaceChildren(...respuesta.data.map((r) => filaRecordatorio(r, clientes)));

        const pendientes = respuesta.data.filter((r) => !r.enviado).length;
        estadoRecordatorios.textContent = respuesta.data.length
            ? respuesta.data.length + (respuesta.data.length === 1 ? ' recordatorio' : ' recordatorios') +
              ' (' + pendientes + (pendientes === 1 ? ' pendiente' : ' pendientes') + ' de enviar)'
            : 'No hay recordatorios por enviar. Se preparan en cada cierre de las 7:00 pm para las citas del día siguiente.';
    }

    // ---------- Acciones ----------
    botonEjecutar.addEventListener('click', async () => {
        const acepto = await confirmar(
            'Ejecutar el cierre ahora',
            'Se hará el cierre de hoy en este momento: resumen del día, registro de citas completadas en el carnet de los clientes y recordatorios para mañana. Es seguro repetirlo: no duplica registros.',
            'Ejecutar ahora'
        );
        if (!acepto) return;

        botonEjecutar.disabled = true;
        mensaje.textContent = 'Ejecutando el cierre...';
        const { data, error } = await db.rpc('ejecutar_cierre_diario');
        botonEjecutar.disabled = false;

        if (error) {
            mensaje.textContent = textoErrorRpc(error);
            return;
        }

        const resultado = Array.isArray(data) ? data[0] : data;
        mensaje.textContent = resultado && resultado.mensaje ? resultado.mensaje : 'Cierre ejecutado.';
        await Promise.all([cargarCierres(), cargarRecordatorios(), cargarEstado()]);
    });

    botonPausar.addEventListener('click', async () => {
        if (!cronExiste) return;
        const pausar = cronActivo;
        const acepto = await confirmar(
            pausar ? 'Pausar el cron' : 'Reactivar el cron',
            pausar
                ? 'El cierre dejará de ejecutarse solo a las 7:00 pm hasta que lo reactives. Podrás seguir usando "Ejecutar ahora".'
                : 'El cierre volverá a ejecutarse solo todos los días a las 7:00 pm.',
            pausar ? 'Pausar' : 'Reactivar'
        );
        if (!acepto) return;

        const { error } = await db.rpc('cron_activar', { p_activo: !pausar });
        if (error) {
            mensaje.textContent = textoErrorRpc(error);
            return;
        }
        await cargarEstado();
    });

    // ---------- Al abrir la sección ----------
    function abrir() {
        cargarEstado();
        cargarCierres();
        cargarRecordatorios();
        pintarProxima();
        if (!temporizador) temporizador = setInterval(pintarProxima, 60000);
    }

    document.querySelectorAll('[data-vista="cron"]').forEach((elemento) => {
        elemento.addEventListener('click', abrir);
    });
})();
