// =========================================
// HISTORIAL DEL CLIENTE (carnet de servicio)
//
// El cliente ve SOLO lo suyo (la base de datos lo garantiza): sus puntos,
// sus vehículos con foto y el historial de servicios. Es de solo lectura.
//
// Requiere: supabase.js y guard.js (cargados antes) y haber corrido sql/historial.sql.
// =========================================
(async function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    if (!$('vista-historial') || !window.sesionLista) return;

    const perfil = await window.sesionLista;
    if (!perfil || perfil.rol !== 'cliente') return;

    const estado = $('estadoMiHistorial');
    const listaVehiculos = $('listaMisVehiculos');
    const listaHistorial = $('listaMiHistorial');

    function textoFecha(fecha) {
        return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
            timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });
    }

    const nombreVehiculo = (v) => (v.marca + ' ' + v.modelo + (v.anio ? ' ' + v.anio : '')).trim();

    function crear(etiqueta, clase, texto) {
        const el = document.createElement(etiqueta);
        if (clase) el.className = clase;
        if (texto !== undefined) el.textContent = texto;
        return el;
    }

    const ICONO_AUTO =
        '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M5 17h14"/><path d="M3 13l2-6a2 2 0 0 1 2-1h10a2 2 0 0 1 2 1l2 6v4H3z"/>' +
        '<circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/></svg>';

    function tarjetaVehiculo(vehiculo, direccionFoto) {
        const caja = crear('article', 'vehiculo-tarjeta');

        const foto = crear('div', 'vehiculo-foto');
        if (direccionFoto) {
            const imagen = document.createElement('img');
            imagen.src = direccionFoto;
            imagen.alt = 'Foto de ' + nombreVehiculo(vehiculo);
            imagen.loading = 'lazy';
            foto.appendChild(imagen);
        } else {
            foto.classList.add('sin-foto');
            foto.innerHTML = ICONO_AUTO; // icono fijo del propio código
            foto.appendChild(crear('span', '', 'Sin foto'));
        }
        caja.appendChild(foto);

        const info = crear('div', 'vehiculo-info');
        info.appendChild(crear('h3', '', nombreVehiculo(vehiculo)));
        const detalle = [vehiculo.placas ? 'Placas ' + vehiculo.placas : null, vehiculo.color].filter(Boolean).join(' · ');
        info.appendChild(crear('p', '', detalle || 'Sin más datos'));
        caja.appendChild(info);

        return caja;
    }

    function linea(etiqueta, valor) {
        const p = crear('p', 'cita-detalle');
        p.appendChild(crear('strong', '', etiqueta + ': '));
        p.append(valor);
        return p;
    }

    function tarjetaRegistro(registro, vehiculos) {
        const esServicio = registro.tipo === 'servicio';
        const caja = crear('article', 'cita-tarjeta registro-' + registro.tipo);

        const encabezado = crear('div', 'cita-encabezado');
        const bloque = document.createElement('div');
        const fecha = textoFecha(registro.fecha);
        bloque.appendChild(crear('p', 'cita-fecha', fecha.charAt(0).toUpperCase() + fecha.slice(1)));
        bloque.appendChild(crear('p', 'cita-hora', esServicio ? 'Servicio realizado' : 'Canje de puntos'));
        encabezado.appendChild(bloque);
        encabezado.appendChild(crear('span', 'puntos-insignia ' + (esServicio ? 'suma' : 'resta'),
            (esServicio ? '+' : '-') + registro.puntos + ' pts'));
        caja.appendChild(encabezado);

        caja.appendChild(linea(esServicio ? 'Servicio' : 'Canje', registro.servicio));

        const vehiculo = vehiculos.find((v) => v.id === registro.vehiculo_id);
        const textoVehiculo = vehiculo ? nombreVehiculo(vehiculo) : registro.vehiculo_texto;
        if (esServicio && textoVehiculo) caja.appendChild(linea('Vehículo', textoVehiculo));
        if (registro.kilometraje !== null) caja.appendChild(linea('Kilometraje', registro.kilometraje.toLocaleString('es-MX') + ' km'));
        if (registro.costo !== null) {
            caja.appendChild(linea('Costo', new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(registro.costo)));
        }
        if (registro.notas) caja.appendChild(linea('Notas', registro.notas));

        return caja;
    }

    async function cargar() {
        estado.textContent = 'Cargando tu carnet...';

        const [respuestaVehiculos, respuestaHistorial] = await Promise.all([
            db.from('vehiculos').select('*').order('creado_en', { ascending: true }),
            db.from('historial').select('*').order('fecha', { ascending: false }).order('id', { ascending: false })
        ]);

        if (respuestaVehiculos.error || respuestaHistorial.error) {
            estado.textContent = 'No se pudo cargar tu historial. Inténtalo más tarde.';
            return;
        }

        const vehiculos = respuestaVehiculos.data;
        const registros = respuestaHistorial.data;

        // Fotos (direcciones temporales de una hora)
        const fotos = new Map();
        const rutas = vehiculos.map((v) => v.foto_path).filter(Boolean);
        if (rutas.length) {
            const { data } = await db.storage.from('vehiculos').createSignedUrls(rutas, 3600);
            (data || []).forEach((item) => { if (item.signedUrl) fotos.set(item.path, item.signedUrl); });
        }

        // Carnet
        const saldo = registros.reduce((total, r) => total + (r.tipo === 'servicio' ? r.puntos : -r.puntos), 0);
        const servicios = registros.filter((r) => r.tipo === 'servicio').length;
        $('miCarnetNombre').textContent = perfil.nombre || perfil.email;
        $('misPuntos').textContent = String(saldo);
        $('misServicios').textContent = servicios + (servicios === 1 ? ' servicio' : ' servicios');
        $('misVehiculos').textContent = vehiculos.length + (vehiculos.length === 1 ? ' vehículo' : ' vehículos');

        listaVehiculos.replaceChildren(...(vehiculos.length
            ? vehiculos.map((v) => tarjetaVehiculo(v, v.foto_path ? fotos.get(v.foto_path) : null))
            : [crear('p', 'estado-tabla', 'Aún no hay vehículos registrados en tu carnet.')]));

        listaHistorial.replaceChildren(...(registros.length
            ? registros.map((r) => tarjetaRegistro(r, vehiculos))
            : [crear('p', 'estado-tabla', 'Todavía no tienes servicios en tu historial.')]));

        estado.textContent = 'Cada servicio que realices con nosotros suma puntos a tu carnet.';
    }

    await cargar();
})();
