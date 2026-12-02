// =========================================
// HISTORIAL Y CARNET DE SERVICIO (panel, solo administrador)
//
// - Elige un cliente y verás su carnet: puntos, vehículos (con foto) e historial.
// - Registrar servicios (suman puntos) y canjear puntos (los restan).
// - Agregar vehículos y subir la foto de cada uno (se guarda en un almacenamiento privado).
//
// Requiere: supabase.js y guard.js (cargados antes) y haber corrido sql/historial.sql.
// Cargar después de panel.js.
// =========================================
(async function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    if (!$('vista-historial') || !window.sesionLista) return;

    const perfil = await window.sesionLista;
    if (!perfil || perfil.rol !== 'admin') return; // los demás ni ven el botón

    $('menuHistorial').hidden = false;

    // ===== REGLAS (iguales a sql/cierre-diario.sql) =====
    const PUNTOS_POR_SERVICIO = 10;
    const BUCKET = 'vehiculos';

    // ---------- Elementos ----------
    const selector = $('histCliente');
    const estado = $('estadoHistorial');
    const carnet = $('carnet');
    const listaVehiculos = $('listaVehiculos');
    const cuerpo = $('cuerpoHistorial');

    const dlgVehiculo = $('dialogoVehiculo');
    const frmVehiculo = $('formularioVehiculo');
    const dlgRegistro = $('dialogoRegistro');
    const frmRegistro = $('formularioRegistro');
    const dlgConfirmar = $('dialogoConfirmarHistorial');

    const svg = (trazos, tam) =>
        '<svg viewBox="0 0 24 24" width="' + (tam || 18) + '" height="' + (tam || 18) + '" fill="none" stroke="currentColor" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + trazos + '</svg>';

    const ICONOS = {
        editar: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'),
        borrar: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'),
        auto: svg('<path d="M5 17h14"/><path d="M3 13l2-6a2 2 0 0 1 2-1h10a2 2 0 0 1 2 1l2 6v4H3z"/><circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/>', 44)
    };

    let clientes = [];
    let puntosPorCliente = new Map();
    let cliente = null;       // cliente elegido
    let vehiculos = [];
    let registros = [];
    let fotos = new Map();    // ruta -> dirección temporal de la foto

    // ---------- Utilidades ----------
    const nombreCompleto = (c) => ((c.nombre || '') + ' ' + (c.apellidos || '')).trim();
    const nombreVehiculo = (v) => (v.marca + ' ' + v.modelo + (v.anio ? ' ' + v.anio : '')).trim();

    const hoyMX = () => new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());

    function textoFecha(fecha) {
        return new Date(fecha + 'T12:00:00Z').toLocaleDateString('es-MX', {
            timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric'
        });
    }

    const formatoDinero = (valor) => (valor === null || valor === undefined)
        ? '—'
        : new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(valor);

    function saldoPuntos() {
        return registros.reduce((total, r) => total + (r.tipo === 'servicio' ? r.puntos : -r.puntos), 0);
    }

    function textoError(error) {
        if (error.code === 'P0001') return error.message;
        if (error.code === '42P01') return 'Faltan tablas del historial. Corre sql/historial.sql en Supabase.';
        if (error.code === '42501') return 'No tienes permiso para esta acción.';
        return 'No se pudo completar la acción. ' + (error.message || '');
    }

    function crear(etiqueta, clase, texto) {
        const el = document.createElement(etiqueta);
        if (clase) el.className = clase;
        if (texto !== undefined) el.textContent = texto;
        return el;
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

    function confirmar(titulo, texto, textoBoton) {
        return new Promise((resolver) => {
            $('tituloConfirmarHistorial').textContent = titulo;
            $('textoConfirmarHistorial').textContent = texto;
            $('botonConfirmarHistorial').textContent = textoBoton;
            dlgConfirmar.returnValue = '';
            dlgConfirmar.addEventListener('close', () => resolver(dlgConfirmar.returnValue === 'si'), { once: true });
            dlgConfirmar.showModal();
        });
    }

    // ---------- Imágenes ----------
    // Reduce la foto (máximo 1280 px) y la pasa a JPG para que pese poco
    function prepararImagen(archivo) {
        return new Promise((resolver, rechazar) => {
            const url = URL.createObjectURL(archivo);
            const imagen = new Image();
            imagen.onload = () => {
                URL.revokeObjectURL(url);
                const escala = Math.min(1, 1280 / Math.max(imagen.naturalWidth, imagen.naturalHeight));
                const lienzo = document.createElement('canvas');
                lienzo.width = Math.round(imagen.naturalWidth * escala);
                lienzo.height = Math.round(imagen.naturalHeight * escala);
                lienzo.getContext('2d').drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
                lienzo.toBlob(
                    (blob) => (blob ? resolver(blob) : rechazar(new Error('No se pudo procesar la imagen.'))),
                    'image/jpeg', 0.85
                );
            };
            imagen.onerror = () => {
                URL.revokeObjectURL(url);
                rechazar(new Error('Ese archivo no se pudo leer como imagen. Usa una foto JPG o PNG.'));
            };
            imagen.src = url;
        });
    }

    async function resolverFotos() {
        fotos = new Map();
        const rutas = vehiculos.map((v) => v.foto_path).filter(Boolean);
        if (!rutas.length) return;

        const { data, error } = await db.storage.from(BUCKET).createSignedUrls(rutas, 3600);
        if (error || !data) return;
        data.forEach((item) => { if (item.signedUrl) fotos.set(item.path, item.signedUrl); });
    }

    // ---------- Pantalla ----------
    function pintarCarnet() {
        $('carnetNombre').textContent = nombreCompleto(cliente);
        $('carnetTelefono').textContent = cliente.telefono ? 'Tel. ' + cliente.telefono : 'Sin teléfono registrado';

        const saldo = saldoPuntos();
        $('carnetPuntos').textContent = String(saldo);

        const servicios = registros.filter((r) => r.tipo === 'servicio').length;
        $('carnetServicios').textContent = servicios + (servicios === 1 ? ' servicio' : ' servicios');
        $('carnetVehiculos').textContent = vehiculos.length + (vehiculos.length === 1 ? ' vehículo' : ' vehículos');
        $('botonCanje').disabled = saldo <= 0;
    }

    function tarjetaVehiculo(vehiculo) {
        const caja = crear('article', 'vehiculo-tarjeta');

        const foto = crear('div', 'vehiculo-foto');
        const direccion = vehiculo.foto_path ? fotos.get(vehiculo.foto_path) : null;
        if (direccion) {
            const imagen = document.createElement('img');
            imagen.src = direccion;
            imagen.alt = 'Foto de ' + nombreVehiculo(vehiculo);
            imagen.loading = 'lazy';
            foto.appendChild(imagen);
        } else {
            foto.classList.add('sin-foto');
            foto.innerHTML = ICONOS.auto; // icono fijo del propio código
            foto.appendChild(crear('span', '', 'Sin foto'));
        }
        caja.appendChild(foto);

        const info = crear('div', 'vehiculo-info');
        info.appendChild(crear('h3', '', nombreVehiculo(vehiculo)));
        const detalle = [vehiculo.placas ? 'Placas ' + vehiculo.placas : null, vehiculo.color].filter(Boolean).join(' · ');
        info.appendChild(crear('p', '', detalle || 'Sin más datos'));
        caja.appendChild(info);

        const acciones = crear('div', 'vehiculo-acciones');
        acciones.appendChild(botonIcono('editar', 'Modificar vehículo y foto', '', () => abrirVehiculo(vehiculo)));
        caja.appendChild(acciones);

        return caja;
    }

    function celda(texto, clase) {
        const td = crear('td', clase, texto);
        return td;
    }

    function filaRegistro(registro) {
        const tr = document.createElement('tr');

        const fecha = celda(textoFecha(registro.fecha));
        fecha.setAttribute('data-orden', registro.fecha);
        tr.appendChild(fecha);

        const v = vehiculos.find((x) => x.id === registro.vehiculo_id);
        tr.appendChild(celda(v ? nombreVehiculo(v) : (registro.vehiculo_texto || '—'), 'celda-larga'));

        const celdaTipo = document.createElement('td');
        celdaTipo.appendChild(crear('span', 'etiqueta-servicio ' + (registro.tipo === 'servicio' ? 'activo' : 'inactivo'),
            registro.tipo === 'servicio' ? 'Servicio' : 'Canje'));
        tr.appendChild(celdaTipo);

        const servicio = celda(registro.servicio, 'celda-larga');
        servicio.title = registro.servicio + (registro.notas ? ' - ' + registro.notas : '');
        tr.appendChild(servicio);

        tr.appendChild(celda(registro.kilometraje === null ? '—' : registro.kilometraje.toLocaleString('es-MX')));
        tr.appendChild(celda(formatoDinero(registro.costo)));

        const signo = registro.tipo === 'servicio' ? 1 : -1;
        const puntos = celda((signo > 0 ? '+' : '-') + registro.puntos);
        puntos.setAttribute('data-orden', String(signo * registro.puntos));
        puntos.classList.add(signo > 0 ? 'puntos-suma' : 'puntos-resta');
        tr.appendChild(puntos);

        const celdaAcciones = crear('td', 'celda-acciones');
        const acciones = crear('div', 'acciones');
        acciones.append(
            botonIcono('editar', 'Modificar registro', '', () => abrirRegistro(registro.tipo, registro)),
            botonIcono('borrar', 'Borrar registro', 'peligro', () => borrarRegistro(registro))
        );
        celdaAcciones.appendChild(acciones);
        tr.appendChild(celdaAcciones);

        return tr;
    }

    function pintar() {
        pintarCarnet();
        listaVehiculos.replaceChildren(...(vehiculos.length
            ? vehiculos.map(tarjetaVehiculo)
            : [crear('p', 'estado-tabla', 'Este cliente todavía no tiene vehículos. Usa "Agregar vehículo".')]));
        cuerpo.replaceChildren(...registros.map(filaRegistro));
        estado.textContent = registros.length
            ? registros.length + (registros.length === 1 ? ' registro en el historial' : ' registros en el historial')
            : 'Este cliente todavía no tiene registros en su historial.';
    }

    // ---------- Carga de datos ----------
    async function cargarClientes() {
        const [respuestaClientes, respuestaPuntos] = await Promise.all([
            db.from('clientes').select('id, nombre, apellidos, telefono').order('nombre', { ascending: true }),
            db.rpc('puntos_por_cliente')
        ]);

        if (respuestaClientes.error) {
            estado.textContent = 'No se pudo cargar la lista de clientes.';
            return;
        }

        clientes = respuestaClientes.data;
        puntosPorCliente = new Map((respuestaPuntos.data || []).map((p) => [p.cliente_id, p.puntos]));

        const elegido = cliente ? String(cliente.id) : '';
        const opciones = [new Option('Selecciona un cliente', '')];
        clientes.forEach((c) => {
            const pts = puntosPorCliente.get(c.id) || 0;
            opciones.push(new Option(nombreCompleto(c) + ' - ' + pts + ' pts', String(c.id)));
        });
        selector.replaceChildren(...opciones);
        selector.value = elegido;
    }

    async function cargarCliente(silencioso) {
        if (!cliente) {
            carnet.hidden = true;
            estado.textContent = clientes.length ? 'Elige un cliente para ver su carnet.' : 'Todavía no hay clientes registrados.';
            return;
        }

        if (!silencioso) estado.textContent = 'Cargando carnet...';

        const [respuestaVehiculos, respuestaHistorial] = await Promise.all([
            db.from('vehiculos').select('*').eq('cliente_id', cliente.id).order('creado_en', { ascending: true }),
            db.from('historial').select('*').eq('cliente_id', cliente.id)
                .order('fecha', { ascending: false }).order('id', { ascending: false })
        ]);

        const fallo = respuestaVehiculos.error || respuestaHistorial.error;
        if (fallo) {
            carnet.hidden = true;
            estado.textContent = 'No se pudo cargar el carnet. Revisa que corriste sql/historial.sql en Supabase.';
            return;
        }

        vehiculos = respuestaVehiculos.data;
        registros = respuestaHistorial.data;
        await resolverFotos();

        carnet.hidden = false;
        pintar();
    }

    selector.addEventListener('change', () => {
        cliente = clientes.find((c) => String(c.id) === selector.value) || null;
        cargarCliente(false);
    });

    // ---------- Vehículo ----------
    let modoVehiculo = 'nuevo';
    let vehiculoActual = null;
    let archivoFoto = null;
    let quitarFoto = false;
    let urlVista = null;

    function mostrarVista(direccion) {
        const vista = $('vehVista');
        if (urlVista) { URL.revokeObjectURL(urlVista); urlVista = null; }
        if (direccion) {
            vista.src = direccion;
            vista.hidden = false;
            $('vehSinFoto').hidden = true;
        } else {
            vista.removeAttribute('src');
            vista.hidden = true;
            $('vehSinFoto').hidden = false;
        }
        $('botonQuitarFoto').hidden = !direccion;
    }

    function abrirVehiculo(vehiculo) {
        modoVehiculo = vehiculo ? 'editar' : 'nuevo';
        vehiculoActual = vehiculo || null;
        archivoFoto = null;
        quitarFoto = false;

        frmVehiculo.reset();
        $('errorVehiculo').textContent = '';
        $('tituloVehiculo').textContent = vehiculo ? 'Modificar vehículo' : 'Agregar vehículo';
        $('botonEliminarVehiculo').hidden = !vehiculo;

        if (vehiculo) {
            $('vehMarca').value = vehiculo.marca || '';
            $('vehModelo').value = vehiculo.modelo || '';
            $('vehAnio').value = vehiculo.anio === null ? '' : String(vehiculo.anio);
            $('vehPlacas').value = vehiculo.placas || '';
            $('vehColor').value = vehiculo.color || '';
        }

        mostrarVista(vehiculo && vehiculo.foto_path ? fotos.get(vehiculo.foto_path) || null : null);
        dlgVehiculo.showModal();
        $('vehMarca').focus();
    }

    $('botonNuevoVehiculo').addEventListener('click', () => abrirVehiculo(null));
    $('botonCancelarVehiculo').addEventListener('click', () => dlgVehiculo.close());

    $('vehFoto').addEventListener('change', () => {
        const archivo = $('vehFoto').files[0];
        $('errorVehiculo').textContent = '';
        if (!archivo) return;

        if (!archivo.type.startsWith('image/')) {
            $('errorVehiculo').textContent = 'Elige un archivo de imagen (JPG o PNG).';
            $('vehFoto').value = '';
            return;
        }
        if (archivo.size > 15 * 1024 * 1024) {
            $('errorVehiculo').textContent = 'La imagen es muy pesada (máximo 15 MB).';
            $('vehFoto').value = '';
            return;
        }

        archivoFoto = archivo;
        quitarFoto = false;
        mostrarVista(null);
        urlVista = URL.createObjectURL(archivo);
        $('vehVista').src = urlVista;
        $('vehVista').hidden = false;
        $('vehSinFoto').hidden = true;
        $('botonQuitarFoto').hidden = false;
    });

    $('botonQuitarFoto').addEventListener('click', () => {
        archivoFoto = null;
        quitarFoto = true;
        $('vehFoto').value = '';
        mostrarVista(null);
    });

    frmVehiculo.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        $('errorVehiculo').textContent = '';

        const marca = $('vehMarca').value.trim();
        const modelo = $('vehModelo').value.trim();
        if (!marca || !modelo) {
            $('errorVehiculo').textContent = 'La marca y el modelo son obligatorios.';
            return;
        }

        const anioTexto = $('vehAnio').value.trim();
        const anio = anioTexto === '' ? null : Number(anioTexto);
        if (anio !== null && (!Number.isInteger(anio) || anio < 1950 || anio > 2100)) {
            $('errorVehiculo').textContent = 'El año debe estar entre 1950 y 2100.';
            return;
        }

        const datos = {
            marca: marca,
            modelo: modelo,
            anio: anio,
            placas: $('vehPlacas').value.trim().toUpperCase() || null,
            color: $('vehColor').value.trim() || null
        };

        $('botonGuardarVehiculo').disabled = true;
        try {
            let id;
            if (modoVehiculo === 'nuevo') {
                datos.cliente_id = cliente.id;
                const { data, error } = await db.from('vehiculos').insert(datos).select('id').single();
                if (error) { $('errorVehiculo').textContent = textoError(error); return; }
                id = data.id;
            } else {
                const { error } = await db.from('vehiculos').update(datos).eq('id', vehiculoActual.id);
                if (error) { $('errorVehiculo').textContent = textoError(error); return; }
                id = vehiculoActual.id;
            }

            // Foto
            let avisoFoto = '';
            if (archivoFoto) {
                try {
                    const blob = await prepararImagen(archivoFoto);
                    const ruta = cliente.id + '/' + id + '.jpg';
                    const subida = await db.storage.from(BUCKET).upload(ruta, blob, {
                        upsert: true, contentType: 'image/jpeg', cacheControl: '3600'
                    });
                    if (subida.error) throw subida.error;
                    const guardado = await db.from('vehiculos').update({ foto_path: ruta }).eq('id', id);
                    if (guardado.error) throw guardado.error;
                } catch (e) {
                    avisoFoto = 'El vehículo se guardó, pero no se pudo subir la foto: ' + (e.message || 'error desconocido') +
                        ' (¿corriste sql/historial.sql completo?)';
                }
            } else if (quitarFoto && vehiculoActual && vehiculoActual.foto_path) {
                await db.storage.from(BUCKET).remove([vehiculoActual.foto_path]);
                await db.from('vehiculos').update({ foto_path: null }).eq('id', id);
            }

            if (avisoFoto) {
                $('errorVehiculo').textContent = avisoFoto;
                await cargarCliente(true);
                return;
            }

            dlgVehiculo.close();
            await cargarCliente(true);
        } catch (e) {
            $('errorVehiculo').textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            $('botonGuardarVehiculo').disabled = false;
        }
    });

    $('botonEliminarVehiculo').addEventListener('click', async () => {
        if (!vehiculoActual) return;
        dlgVehiculo.close();

        const acepto = await confirmar(
            'Borrar vehículo',
            '¿Borrar ' + nombreVehiculo(vehiculoActual) + '? Sus registros del historial se conservan, pero ya no quedarán ligados a este vehículo.',
            'Borrar vehículo'
        );
        if (!acepto) return;

        if (vehiculoActual.foto_path) await db.storage.from(BUCKET).remove([vehiculoActual.foto_path]);
        const { error } = await db.from('vehiculos').delete().eq('id', vehiculoActual.id);
        if (error) { estado.textContent = textoError(error); return; }
        await cargarCliente(true);
    });

    // ---------- Registro (servicio o canje) ----------
    let modoRegistro = 'nuevo';
    let registroActual = null;

    function ajustarFormularioRegistro() {
        const esServicio = $('regTipo').value === 'servicio';
        $('bloqueServicioExtra').hidden = !esServicio;
        $('bloqueVehiculoRegistro').hidden = !esServicio;
        $('etiquetaServicio').textContent = esServicio ? 'Servicio realizado *' : 'Qué se canjea *';
        $('regServicio').placeholder = esServicio ? 'Ej. Cambio de aceite y filtro' : 'Ej. Descuento en el siguiente servicio';

        // Puntos disponibles para canjear (si se edita un canje, sus propios puntos se devuelven al saldo)
        const propios = (modoRegistro === 'editar' && registroActual && registroActual.tipo === 'canje') ? registroActual.puntos : 0;
        const propiosServicio = (modoRegistro === 'editar' && registroActual && registroActual.tipo === 'servicio') ? registroActual.puntos : 0;
        const disponible = saldoPuntos() + propios - propiosServicio;

        $('ayudaPuntos').textContent = esServicio
            ? 'Por defecto se otorgan ' + PUNTOS_POR_SERVICIO + ' puntos por servicio. Puedes cambiarlos.'
            : 'Puntos disponibles para canjear: ' + Math.max(disponible, 0) + '.';
        $('regPuntos').min = esServicio ? '0' : '1';
        if (!esServicio) $('regPuntos').max = String(Math.max(disponible, 1));
        else $('regPuntos').removeAttribute('max');
    }

    function abrirRegistro(tipo, registro) {
        modoRegistro = registro ? 'editar' : 'nuevo';
        registroActual = registro || null;

        frmRegistro.reset();
        $('errorRegistro').textContent = '';
        $('tituloRegistro').textContent = registro ? 'Modificar registro' : (tipo === 'canje' ? 'Canjear puntos' : 'Registrar servicio');

        // Vehículos del cliente
        const opciones = [new Option('Sin vehículo específico', '')];
        vehiculos.forEach((v) => opciones.push(new Option(nombreVehiculo(v) + (v.placas ? ' (' + v.placas + ')' : ''), String(v.id))));
        $('regVehiculo').replaceChildren(...opciones);

        $('regFecha').max = hoyMX();
        $('regTipo').value = tipo;

        if (registro) {
            $('regFecha').value = registro.fecha;
            $('regVehiculo').value = registro.vehiculo_id ? String(registro.vehiculo_id) : '';
            $('regServicio').value = registro.servicio;
            $('regKm').value = registro.kilometraje === null ? '' : String(registro.kilometraje);
            $('regCosto').value = registro.costo === null ? '' : String(registro.costo);
            $('regPuntos').value = String(registro.puntos);
            $('regNotas').value = registro.notas || '';
        } else {
            $('regFecha').value = hoyMX();
            $('regPuntos').value = tipo === 'servicio' ? String(PUNTOS_POR_SERVICIO) : '';
        }

        ajustarFormularioRegistro();
        dlgRegistro.showModal();
        $('regServicio').focus();
    }

    $('botonNuevoRegistro').addEventListener('click', () => abrirRegistro('servicio', null));
    $('botonCanje').addEventListener('click', () => abrirRegistro('canje', null));
    $('botonCancelarRegistro').addEventListener('click', () => dlgRegistro.close());

    $('regTipo').addEventListener('change', () => {
        if (modoRegistro === 'nuevo') {
            $('regPuntos').value = $('regTipo').value === 'servicio' ? String(PUNTOS_POR_SERVICIO) : '';
        }
        $('tituloRegistro').textContent = modoRegistro === 'nuevo'
            ? ($('regTipo').value === 'canje' ? 'Canjear puntos' : 'Registrar servicio')
            : 'Modificar registro';
        ajustarFormularioRegistro();
    });

    frmRegistro.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        $('errorRegistro').textContent = '';

        const tipo = $('regTipo').value;
        const servicio = $('regServicio').value.trim();
        const fecha = $('regFecha').value;
        const puntos = Number($('regPuntos').value);

        if (!servicio) { $('errorRegistro').textContent = tipo === 'servicio' ? 'Escribe el servicio realizado.' : 'Escribe qué se canjea.'; return; }
        if (!fecha) { $('errorRegistro').textContent = 'Elige la fecha.'; return; }
        if (!Number.isInteger(puntos) || puntos < 0 || (tipo === 'canje' && puntos < 1)) {
            $('errorRegistro').textContent = 'Los puntos deben ser un número entero' + (tipo === 'canje' ? ' mayor a cero.' : ' igual o mayor a cero.');
            return;
        }

        const kmTexto = $('regKm').value.trim();
        const costoTexto = $('regCosto').value.trim();
        const vehiculoId = tipo === 'servicio' && $('regVehiculo').value ? Number($('regVehiculo').value) : null;
        const vehiculo = vehiculoId ? vehiculos.find((v) => v.id === vehiculoId) : null;

        const datos = {
            tipo: tipo,
            fecha: fecha,
            servicio: servicio,
            vehiculo_id: vehiculoId,
            vehiculo_texto: vehiculo ? nombreVehiculo(vehiculo) : (modoRegistro === 'editar' && !vehiculoId && tipo === 'servicio' ? registroActual.vehiculo_texto : null),
            kilometraje: tipo === 'servicio' && kmTexto !== '' ? Number(kmTexto) : null,
            costo: tipo === 'servicio' && costoTexto !== '' ? Number(costoTexto) : null,
            puntos: puntos,
            notas: $('regNotas').value.trim() || null
        };

        if ((datos.kilometraje !== null && (!Number.isInteger(datos.kilometraje) || datos.kilometraje < 0)) ||
            (datos.costo !== null && (Number.isNaN(datos.costo) || datos.costo < 0))) {
            $('errorRegistro').textContent = 'Revisa el kilometraje y el costo: deben ser números iguales o mayores a cero.';
            return;
        }

        $('botonGuardarRegistro').disabled = true;
        try {
            const respuesta = modoRegistro === 'nuevo'
                ? await db.from('historial').insert({ ...datos, cliente_id: cliente.id })
                : await db.from('historial').update(datos).eq('id', registroActual.id);

            if (respuesta.error) {
                $('errorRegistro').textContent = textoError(respuesta.error);
                return;
            }

            dlgRegistro.close();
            await cargarCliente(true);
            await cargarClientes(); // actualiza los puntos que se ven junto al nombre
        } catch (e) {
            $('errorRegistro').textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            $('botonGuardarRegistro').disabled = false;
        }
    });

    async function borrarRegistro(registro) {
        const acepto = await confirmar(
            'Borrar registro',
            '¿Borrar "' + registro.servicio + '" del ' + textoFecha(registro.fecha) + '? Los puntos del cliente se recalculan.',
            'Borrar'
        );
        if (!acepto) return;

        const { error } = await db.from('historial').delete().eq('id', registro.id);
        if (error) {
            estado.textContent = textoError(error);
            return;
        }
        await cargarCliente(true);
        await cargarClientes();
    }

    // ---------- Al abrir la sección ----------
    document.querySelectorAll('[data-vista="historial"]').forEach((elemento) => {
        elemento.addEventListener('click', async () => {
            await cargarClientes();
            await cargarCliente(false);
        });
    });
})();
