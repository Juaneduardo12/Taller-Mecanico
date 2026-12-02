// =========================================
// EMPLEADOS (panel, solo administrador)
//
// - Alta, consulta y modificación de empleados.
// - NO se pueden eliminar: se dan de baja (quedan inactivos) y se pueden reactivar.
//   La base de datos también lo impide (sql/empleados.sql).
//
// Requiere: supabase.js y guard.js (cargados antes) y haber corrido sql/empleados.sql.
// Cargar después de panel.js.
// =========================================
(async function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    if (!$('vista-empleados') || !window.sesionLista) return;

    const perfil = await window.sesionLista;
    if (!perfil || perfil.rol !== 'admin') return; // los demás ni ven el botón

    $('menuEmpleados').hidden = false;

    // ---------- Elementos ----------
    const estado = $('estadoEmpleados');
    const cuerpo = $('cuerpoEmpleados');
    const dialogo = $('dialogoEmpleado');
    const formulario = $('formularioEmpleado');
    const errorForm = $('errorEmpleado');
    const botonGuardar = $('botonGuardarEmpleado');
    const campos = {
        nombre: $('empNombre'),
        apellidos: $('empApellidos'),
        puesto: $('empPuesto'),
        area: $('empArea'),
        telefono: $('empTelefono'),
        correo: $('empCorreo'),
        ingreso: $('empIngreso'),
        notas: $('empNotas'),
        cuenta: $('empCuenta')
    };
    const dialogoBaja = $('dialogoBajaEmpleado');

    const AREAS_BASE = [
        'Administración', 'Atención a clientes', 'Diagnóstico', 'Dirección', 'Electricidad',
        'Innovación', 'Logística', 'Mecánica', 'Operaciones', 'Tecnología', 'Técnica'
    ];

    const svg = (trazos) =>
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + trazos + '</svg>';

    const ICONOS = {
        editar: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'),
        baja: svg('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'),
        reactivar: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>')
    };

    let empleados = [];
    let modo = 'nuevo';
    let actual = null;

    // ---------- Utilidades ----------
    const nombreCompleto = (e) => ((e.nombre || '') + ' ' + (e.apellidos || '')).trim();

    function textoFecha(fecha) {
        if (!fecha) return '—';
        // La fecha viene como AAAA-MM-DD; se lee a mediodía UTC para que no cambie de día
        return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
            timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric'
        });
    }

    function hoyMX() {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(new Date());
    }

    function textoError(error) {
        if (error.code === '23505') return 'Ya existe un empleado con ese correo.';
        if (error.code === '42P01') return 'Falta crear la tabla de empleados. Corre sql/empleados.sql en Supabase.';
        if (error.code === '42501') return 'Solo el administrador puede modificar empleados.';
        if (error.code === 'P0001') return error.message;
        return 'No se pudo guardar el empleado. ' + (error.message || '');
    }

    function celda(texto, clase) {
        const td = document.createElement('td');
        td.textContent = texto;
        if (clase) td.className = clase;
        return td;
    }

    function etiqueta(texto, tipo) {
        const td = document.createElement('td');
        const span = document.createElement('span');
        span.className = 'etiqueta-servicio ' + tipo;
        span.textContent = texto;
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

    // ---------- Tabla ----------
    function fila(empleado) {
        const tr = document.createElement('tr');
        if (!empleado.activo) tr.classList.add('deshabilitado');

        const celdaNombre = celda(nombreCompleto(empleado));
        celdaNombre.setAttribute('data-orden', ((empleado.apellidos || '') + ' ' + empleado.nombre).trim());
        tr.appendChild(celdaNombre);

        tr.appendChild(celda(empleado.puesto));
        tr.appendChild(celda(empleado.area || '—'));
        tr.appendChild(celda(empleado.telefono || '—'));

        const correo = celda(empleado.correo || '—', 'celda-larga');
        if (empleado.correo) correo.title = empleado.correo;
        tr.appendChild(correo);

        const ingreso = celda(textoFecha(empleado.fecha_ingreso));
        if (empleado.fecha_ingreso) ingreso.setAttribute('data-orden', empleado.fecha_ingreso);
        tr.appendChild(ingreso);

        tr.appendChild(etiqueta(empleado.user_id ? 'Con acceso' : 'Sin acceso', empleado.user_id ? 'activo' : 'inactivo'));

        const celdaEstado = etiqueta(empleado.activo ? 'Activo' : 'Baja', empleado.activo ? 'activo' : 'inactivo');
        if (!empleado.activo && empleado.fecha_baja) {
            celdaEstado.firstChild.title = 'Baja el ' + textoFecha(empleado.fecha_baja);
        }
        tr.appendChild(celdaEstado);

        const celdaAcciones = document.createElement('td');
        celdaAcciones.className = 'celda-acciones';
        const acciones = document.createElement('div');
        acciones.className = 'acciones';
        acciones.append(
            botonIcono('editar', 'Modificar empleado', '', () => abrirEdicion(empleado)),
            empleado.activo
                ? botonIcono('baja', 'Dar de baja', 'peligro', () => cambiarEstado(empleado, false))
                : botonIcono('reactivar', 'Reactivar empleado', '', () => cambiarEstado(empleado, true))
        );
        celdaAcciones.appendChild(acciones);
        tr.appendChild(celdaAcciones);

        return tr;
    }

    function llenarAreas() {
        const todas = new Set(AREAS_BASE);
        empleados.forEach((e) => { if (e.area) todas.add(e.area); });
        $('listaAreas').replaceChildren(...Array.from(todas).sort((a, b) => a.localeCompare(b, 'es')).map((nombre) => {
            const opcion = document.createElement('option');
            opcion.value = nombre;
            return opcion;
        }));
    }

    async function cargar(silencioso) {
        if (!silencioso) estado.textContent = 'Cargando empleados...';

        const { data, error } = await db
            .from('empleados')
            .select('*')
            .order('nombre', { ascending: true });

        if (error) {
            cuerpo.replaceChildren();
            estado.textContent = 'No se pudieron cargar los empleados. Revisa que corriste el SQL (sql/empleados.sql).';
            return;
        }

        empleados = data;
        cuerpo.replaceChildren(...data.map(fila));
        llenarAreas();

        const activos = data.filter((e) => e.activo).length;
        estado.textContent = data.length
            ? data.length + (data.length === 1 ? ' empleado' : ' empleados') + ' (' + activos + ' activos)'
            : 'Aún no hay empleados. Usa el botón Nuevo para agregar el primero.';
    }

    // ---------- Baja y reactivación (nunca se elimina) ----------
    function confirmar(titulo, texto, textoBoton, peligro) {
        return new Promise((resolver) => {
            $('tituloBajaEmpleado').textContent = titulo;
            $('textoBajaEmpleado').textContent = texto;
            const boton = $('botonConfirmarBaja');
            boton.textContent = textoBoton;
            boton.className = peligro ? 'boton-peligro' : 'boton-primario';
            dialogoBaja.returnValue = '';
            dialogoBaja.addEventListener('close', () => resolver(dialogoBaja.returnValue === 'si'), { once: true });
            dialogoBaja.showModal();
        });
    }

    async function cambiarEstado(empleado, activo) {
        const acepto = activo
            ? await confirmar('Reactivar empleado', '¿Reactivar a ' + nombreCompleto(empleado) + '?', 'Reactivar', false)
            : await confirmar(
                'Dar de baja',
                '¿Dar de baja a ' + nombreCompleto(empleado) + '? No se elimina: queda como inactivo con la fecha de hoy y se puede reactivar.',
                'Dar de baja', true);
        if (!acepto) return;

        const { error } = await db.from('empleados').update({ activo: activo }).eq('id', empleado.id);
        if (error) {
            estado.textContent = textoError(error);
            return;
        }
        cargar(true);
    }

    // ---------- Formulario ----------
    function abrir(titulo) {
        $('tituloEmpleado').textContent = titulo;
        errorForm.textContent = '';
        campos.ingreso.max = hoyMX();
        dialogo.showModal();
        campos.nombre.focus();
    }

    function abrirNuevo() {
        modo = 'nuevo';
        actual = null;
        formulario.reset();
        campos.cuenta.value = 'Sin acceso al sistema (se asigna desde Supabase)';
        abrir('Nuevo empleado');
    }

    function abrirEdicion(empleado) {
        modo = 'editar';
        actual = empleado;
        formulario.reset();

        campos.nombre.value = empleado.nombre || '';
        campos.apellidos.value = empleado.apellidos || '';
        campos.puesto.value = empleado.puesto || '';
        campos.area.value = empleado.area || '';
        campos.telefono.value = empleado.telefono || '';
        campos.correo.value = empleado.correo || '';
        campos.ingreso.value = empleado.fecha_ingreso || '';
        campos.notas.value = empleado.notas || '';
        campos.cuenta.value = empleado.user_id ? 'Con acceso al sistema' : 'Sin acceso al sistema (se asigna desde Supabase)';
        abrir('Modificar empleado');
    }

    $('botonNuevoEmpleado').addEventListener('click', abrirNuevo);
    $('botonCancelarEmpleado').addEventListener('click', () => dialogo.close());

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        errorForm.textContent = '';

        const nombre = campos.nombre.value.trim();
        const puesto = campos.puesto.value.trim();
        if (!nombre || !puesto) {
            errorForm.textContent = 'El nombre y el puesto son obligatorios.';
            return;
        }

        const datos = {
            nombre: nombre,
            apellidos: campos.apellidos.value.trim() || null,
            puesto: puesto,
            area: campos.area.value.trim() || null,
            telefono: campos.telefono.value.trim() || null,
            correo: campos.correo.value.trim().toLowerCase() || null,
            fecha_ingreso: campos.ingreso.value || null,
            notas: campos.notas.value.trim() || null
        };

        botonGuardar.disabled = true;
        try {
            const respuesta = modo === 'nuevo'
                ? await db.from('empleados').insert(datos)
                : await db.from('empleados').update(datos).eq('id', actual.id);

            if (respuesta.error) {
                errorForm.textContent = textoError(respuesta.error);
                return;
            }

            dialogo.close();
            cargar(true);
        } catch (e) {
            errorForm.textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            botonGuardar.disabled = false;
        }
    });

    // Al abrir Empleados desde el menú se cargan los datos
    document.querySelectorAll('[data-vista="empleados"]').forEach((elemento) => {
        elemento.addEventListener('click', () => cargar(false));
    });
})();
