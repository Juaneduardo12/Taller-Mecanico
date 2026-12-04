// =========================================
// INVENTARIO: MODIFICAR PRODUCTOS
//
// Agrega a cada fila de la tabla de Inventario un botón "Modificar" (lápiz) que abre una
// ventana con todos los datos del producto: código, nombre, categoría, marca, precio,
// stock, stock mínimo y proveedor. También funciona con productos deshabilitados.
//
// No toca panel.js: detecta cuando la tabla se dibuja y agrega el botón en cada fila.
// Si cambias el nombre o el código, los lotes y movimientos de trazabilidad del producto
// se conservan (están ligados por su número interno, no por el nombre).
//
// Requiere: supabase.js y guard.js (cargados antes) y el bloque "dialogoEditarProducto"
// de panel.html. Cargar después de panel.js.
// =========================================
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);

    const cuerpo = $('cuerpoInventario');
    const dialogo = $('dialogoEditarProducto');
    if (!cuerpo || !dialogo) return;

    const formulario = $('formularioEditarProducto');
    const errorForm = $('errorEditarProducto');
    const botonGuardar = $('botonGuardarProducto');
    const campos = {
        codigo: $('prodCodigo'),
        nombre: $('prodNombre'),
        categoria: $('prodCategoria'),
        marca: $('prodMarca'),
        precio: $('prodPrecio'),
        stock: $('prodStock'),
        stock_minimo: $('prodStockMinimo'),
        proveedor_id: $('prodProveedor')
    };

    const ICONO_EDITAR =
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>';

    let productoActual = null;

    // ---------- Identificar el producto de una fila ----------
    // La fila no trae su número interno, así que se busca por código (único) o, si no tiene, por nombre.
    function nombreDeFila(fila) {
        const celda = fila.cells[1].cloneNode(true);
        celda.querySelectorAll('.etiqueta-estado').forEach((e) => e.remove());
        return celda.textContent.trim();
    }

    async function buscarProducto(fila) {
        const codigo = fila.cells[0].textContent.trim();
        let consulta = db.from('inventario')
            .select('id, codigo, nombre, categoria, marca, precio, stock, stock_minimo, activo, proveedor_id');

        consulta = codigo && codigo !== '—' ? consulta.eq('codigo', codigo) : consulta.eq('nombre', nombreDeFila(fila));
        const { data, error } = await consulta.limit(1);

        if (error || !data || !data.length) return null;
        return data[0];
    }

    // ---------- Botón en cada fila ----------
    function agregarBotones() {
        Array.from(cuerpo.rows).forEach((fila) => {
            const acciones = fila.querySelector('.acciones');
            if (!acciones || acciones.querySelector('[data-editar-producto]')) return;

            const boton = document.createElement('button');
            boton.type = 'button';
            boton.className = 'boton-icono';
            boton.setAttribute('data-editar-producto', '1');
            boton.title = 'Modificar producto';
            boton.setAttribute('aria-label', 'Modificar producto');
            boton.innerHTML = ICONO_EDITAR; // icono fijo del propio código
            boton.addEventListener('click', () => abrirEdicion(fila));
            acciones.insertBefore(boton, acciones.firstChild);
        });
    }

    new MutationObserver(agregarBotones).observe(cuerpo, { childList: true });
    agregarBotones();

    // ---------- Ventana ----------
    function textoError(error) {
        if (error.code === '23505') return 'Ya existe otro producto con ese código.';
        if (error.code === '23514') return 'Algún dato no es válido: revisa precio, stock y stock mínimo.';
        if (error.code === '42501') return 'No tienes permiso para modificar productos.';
        return 'No se pudo guardar el producto. ' + (error.message || '');
    }

    async function abrirEdicion(fila) {
        const producto = await buscarProducto(fila);
        if (!producto) {
            const estado = $('estadoInventario');
            if (estado) estado.textContent = 'No se encontró el producto. Recarga la pantalla e inténtalo de nuevo.';
            return;
        }

        productoActual = producto;
        errorForm.textContent = '';
        $('tituloEditarProducto').textContent = 'Modificar producto';

        const { data } = await db.from('proveedores').select('id, nombre').order('nombre');
        const opciones = [new Option('Sin proveedor', '')].concat((data || []).map((p) => new Option(p.nombre, String(p.id))));
        campos.proveedor_id.replaceChildren(...opciones);

        campos.codigo.value = producto.codigo || '';
        campos.nombre.value = producto.nombre || '';
        campos.categoria.value = producto.categoria || '';
        campos.marca.value = producto.marca || '';
        campos.precio.value = producto.precio === null || producto.precio === undefined ? '' : String(producto.precio);
        campos.stock.value = String(producto.stock);
        campos.stock_minimo.value = String(producto.stock_minimo);
        campos.proveedor_id.value = producto.proveedor_id ? String(producto.proveedor_id) : '';

        dialogo.showModal();
        campos.nombre.focus();
    }

    $('botonCancelarProducto').addEventListener('click', () => dialogo.close());

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        errorForm.textContent = '';

        const nombre = campos.nombre.value.trim();
        if (!nombre) {
            errorForm.textContent = 'Escribe el nombre del producto.';
            return;
        }

        const precioTexto = campos.precio.value.trim();
        const precio = precioTexto === '' ? null : Number(precioTexto);
        const stock = Number(campos.stock.value);
        const stockMinimo = Number(campos.stock_minimo.value);

        if (precio !== null && (Number.isNaN(precio) || precio < 0)) {
            errorForm.textContent = 'El precio debe ser un número igual o mayor a cero.';
            return;
        }
        if (!Number.isInteger(stock) || stock < 0 || !Number.isInteger(stockMinimo) || stockMinimo < 0) {
            errorForm.textContent = 'El stock y el stock mínimo deben ser números enteros iguales o mayores a cero.';
            return;
        }

        const valores = {
            codigo: campos.codigo.value.trim() || null,
            nombre: nombre,
            categoria: campos.categoria.value.trim() || null,
            marca: campos.marca.value.trim() || null,
            precio: precio,
            stock: stock,
            stock_minimo: stockMinimo,
            proveedor_id: campos.proveedor_id.value ? Number(campos.proveedor_id.value) : null
        };

        botonGuardar.disabled = true;
        try {
            const { error } = await db.from('inventario').update(valores).eq('id', productoActual.id);
            if (error) {
                errorForm.textContent = textoError(error);
                return;
            }

            dialogo.close();

            // Vuelve a dibujar la tabla (y el contador del inicio) con el mismo botón de Inventario
            const menu = document.querySelector('.item-menu[data-vista="inventario"]');
            if (menu) menu.click();
        } catch (e) {
            errorForm.textContent = 'Error de conexión. Inténtalo de nuevo.';
        } finally {
            botonGuardar.disabled = false;
        }
    });
})();
