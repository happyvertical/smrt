/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'products.app.categories': 'Categorías',
  'products.app.dashboard': 'Panel',
  'products.app_layout.products': 'Productos',
  'products.app_layout.live': 'En directo',
  'products.app_layout.categories': 'Categorías',
  'products.app_layout.dashboard': 'Panel',
  'products.app_layout.online': 'En línea',
  'products.app_layout.federation': 'Federación',
  'products.demo_page.auto_generated_ca381d': 'Generado automáticamente',
  'products.demo_page.side_by_side': 'En paralelo',
  'products.demo_page.auto_generated_deb2a3': '🤖 Generado automáticamente',
  'products.demo_page.production_ready': '⚡ Listo para producción',
  'products.products_page.products': 'Productos',
  'products.products_page.auto_generated': '🔄 Generado automáticamente',
  'products.products_page.federatable': '📦 Federable',
  'products.products_page.library': '📚 Biblioteca',
  'products.product_card.model': 'Modelo:',
  'products.product_card.category': 'Categoría:',
  'products.product_card.edit': 'Editar',
  'products.product_card.delete': 'Eliminar',
  'products.product_form.description': 'Descripción',
  'products.product_form.price': 'Precio *',
  'products.product_form.category': 'Categoría',
  'products.product_form.tags': 'Etiquetas',
  'products.product_form.cancel': 'Cancelar',
  'products.product_form.saving': 'Guardando...',
  'products.product_form.update_product': 'Actualizar producto',
  'products.product_form.create_product': 'Crear producto',
  'products.auto_form.reset': 'Restablecer',
  'products.product_catalog.products': 'productos',
  'products.product_catalog.error': 'Error:',
  'products.product_catalog.retry': 'Reintentar',
  'products.product_catalog.edit_product': 'Editar producto',
  'products.product_catalog.create_new_product': 'Crear nuevo producto',
  'products.product_form.product_name_is_required':
    'El nombre del producto es obligatorio',
  'products.product_form.price_must_be_non_negative':
    'El precio no puede ser negativo',
  'products.auto_form.product_name': 'Nombre del producto',
  'products.auto_form.enter_product_name': 'Introduzca el nombre del producto',
  'products.auto_form.description': 'Descripción',
  'products.auto_form.product_description': 'Descripción del producto',
  'products.auto_form.category': 'Categoría',
  'products.auto_form.product_category': 'Categoría del producto',
  'products.auto_form.manufacturer': 'Fabricante',
  'products.auto_form.manufacturer_name': 'Nombre del fabricante',
  'products.auto_form.model': 'Modelo',
  'products.auto_form.product_model': 'Modelo del producto',
  'products.auto_form.specifications': 'Especificaciones',
  'products.auto_form.technical_specifications': 'Especificaciones técnicas',
  'products.auto_form.tags': 'Etiquetas',
  'products.auto_form.product_tags': 'Etiquetas del producto',
  'products.product_catalog.are_you_sure_you_want_to_delete_this_product':
    '¿Seguro que desea eliminar este producto?',
  'products.defaults.hello_federation': '¡Hola, federación!',
  'products.defaults.product_information': 'Información del producto',
  'products.defaults.save': 'Guardar',
  'products.labels.enter_comma_separated_values':
    'Introduzca valores separados por comas',
  'products.labels.enter_json_object': 'Introduzca un objeto JSON',
  'products.app.categories_coming_soon':
    'Gestión de categorías próximamente...',
  'products.app.analytics_coming_soon': 'Panel de análisis próximamente...',
  'products.app_layout.service_title': 'Servicio de productos',
  'products.app_layout.footer_copyright':
    '2024 Servicio de productos SMRT - Generado automáticamente con ❤️',
  'products.app_layout.api_docs': 'Documentación de API',
  'products.app_layout.mcp_tools': 'Herramientas MCP',
  'products.demo_page.title': 'Demostración del framework SMRT',
  'products.demo_page.subtitle':
    'Definir una vez, consumir en todas partes - Personalización progresiva',
  'products.demo_page.custom_components_tab': 'Componentes personalizados',
  'products.demo_page.auto_generated_heading':
    'Interfaz generada automáticamente a partir de un objeto SMRT',
  'products.demo_page.auto_generated_description':
    'Este formulario se genera automáticamente a partir de la definición de la clase Product. Los tipos de campo, las etiquetas y las reglas de validación se infieren del esquema TypeScript.',
  'products.demo_page.generated_form_heading': 'Formulario generado',
  'products.demo_page.auto_form_title':
    'Formulario de producto generado automáticamente',
  'products.demo_page.generated_display_heading': 'Vista generada',
  'products.demo_page.custom_components_heading':
    'Componentes personalizados con integración SMRT',
  'products.demo_page.custom_components_description':
    'Estos componentes se crean manualmente usando la estructura de datos SMRT y ofrecen una interfaz y una experiencia personalizadas para requisitos empresariales específicos.',
  'products.demo_page.custom_form_heading': 'Formulario personalizado',
  'products.demo_page.custom_display_heading': 'Vista personalizada',
  'products.demo_page.progressive_heading': 'Personalización progresiva',
  'products.demo_page.progressive_description':
    'Comience con componentes generados automáticamente y personalícelos de forma progresiva. Ambos enfoques utilizan el mismo modelo SMRT Product subyacente.',
  'products.demo_page.feature_zero_config': '✅ Sin configuración',
  'products.demo_page.feature_instant_ui':
    '✅ Interfaz instantánea a partir del esquema',
  'products.demo_page.feature_type_safe': '✅ Tipado seguro por defecto',
  'products.demo_page.feature_prototyping': '⚡ Ideal para prototipos',
  'products.demo_page.custom_components_label': '🎨 Componentes personalizados',
  'products.demo_page.feature_tailored_ux': '✅ Experiencia adaptada',
  'products.demo_page.feature_business_workflows':
    '✅ Flujos específicos del negocio',
  'products.demo_page.feature_advanced_interactions':
    '✅ Interacciones avanzadas',
  'products.demo_page.simple_auto_form_title': 'Formulario automático',
  'products.demo_page.benefits_heading': 'Ventajas del framework SMRT',
  'products.demo_page.benefit_define_once_label': 'Definir una vez:',
  'products.demo_page.benefit_define_once_text':
    'Clase Product con decorador @smrt',
  'products.demo_page.benefit_auto_generate_label': 'Generar automáticamente:',
  'products.demo_page.benefit_auto_generate_text':
    'API REST, herramientas MCP, clientes TypeScript e interfaz predeterminada',
  'products.demo_page.benefit_progressive_label': 'Mejora progresiva:',
  'products.demo_page.benefit_progressive_text':
    'Comience con los valores predeterminados y personalice según lo necesite',
  'products.demo_page.benefit_type_safety_label': 'Seguridad de tipos:',
  'products.demo_page.benefit_type_safety_text':
    'Integración TypeScript de extremo a extremo',
  'products.demo_page.benefit_multiple_consumption_label':
    'Múltiples formas de uso:',
  'products.demo_page.benefit_multiple_consumption_text':
    'Biblioteca, federación e independiente',
  'products.products_page.description':
    'Gestione su catálogo de productos con operaciones CRUD generadas automáticamente, actualizaciones en tiempo real y herramientas de IA mediante MCP.',
  'products.products_page.auto_generated_text':
    'Puntos de acceso de API REST creados automáticamente a partir de la clase Product decorada con @smrt()',
  'products.products_page.ai_ready_heading': '🤖 Preparado para IA',
  'products.products_page.ai_ready_text':
    'Herramientas MCP disponibles para que Claude y otros modelos de IA interactúen con productos',
  'products.products_page.federatable_text':
    'Otras aplicaciones pueden consumir los componentes mediante federación de módulos',
  'products.products_page.library_text':
    'Instalar como paquete NPM: npm install @have/smrt-template',
  'products.product_form.name_label': 'Nombre del producto *',
  'products.product_form.name_placeholder': 'Introduzca el nombre del producto',
  'products.product_form.description_placeholder':
    'Descripción del producto (opcional)',
  'products.product_form.category_placeholder': 'Categoría del producto',
  'products.product_form.tags_placeholder': 'etiqueta1, etiqueta2, etiqueta3',
  'products.product_form.tags_hint': 'Separe las etiquetas con comas',
  'products.product_form.in_stock_label': 'En existencias',
  'products.test_component.title': 'Componente de prueba',
  'products.auto_form.subtitle':
    'Generado automáticamente a partir del modelo SMRT Product',
  'products.auto_form.debug_summary': 'Datos del formulario (depuración)',
  'products.field_renderer.array_hint':
    'Introduzca valores separados por comas',
  'products.field_renderer.object_hint': 'Introduzca JSON válido',
  'products.category_manager.title': 'Gestor de categorías',
  'products.category_manager.subtitle': 'Gestionar categorías de productos',
  'products.category_manager.coming_soon':
    'Función de gestión de categorías próximamente...',
  'products.category_manager.will_include': 'Incluirá:',
  'products.category_manager.create_edit': 'Crear y editar categorías',
  'products.category_manager.organize_hierarchy':
    'Organizar la jerarquía de categorías',
  'products.category_manager.manage_permissions':
    'Gestionar permisos de categorías',
  'products.category_manager.analytics': 'Análisis de categorías',
  'products.live_page.title': 'Productos en directo',
  'products.live_page.description':
    'El entorno de navegador @happyvertical/smrt-web como almacén de referencia: filas en directo e inserción optimista, cargado en un fragmento separado para que las páginas públicas no carguen el motor.',
  'products.live_page.load_failed': 'No se pudo cargar el entorno:',
  'products.live_page.loading_runtime': 'Cargando entorno en directo…',
  'products.live_list.title': 'Productos en directo',
  'products.live_list.hint':
    'Filas reactivas del entorno @happyvertical/smrt-web. La inserción de productos es optimista.',
  'products.live_list.name_placeholder': 'Nombre del nuevo producto',
  'products.live_list.add': 'Añadir producto',
  'products.live_list.adding': 'Añadiendo…',
  'products.live_list.insert_failed': 'La inserción falló:',
  'products.live_list.load_failed': 'No se pudo cargar:',
  'products.live_list.empty': 'Aún no hay productos.',
  'products.live_list.loading': 'Cargando…',
  'products.product_catalog.title': 'Catálogo de productos',
  'products.product_catalog.in_stock': 'en existencias',
  'products.product_catalog.total_value': 'Valor total:',
  'products.product_catalog.search_placeholder': 'Buscar productos...',
  'products.product_catalog.all_categories': 'Todas las categorías',
  'products.product_catalog.add_product': 'Añadir producto',
  'products.product_catalog.loading': 'Cargando productos...',
  'products.product_catalog.empty':
    'Aún no hay productos. ¡Cree su primer producto para comenzar!',
  'products.product_catalog.create_first': 'Crear primer producto',
  'products.product_catalog.no_match':
    'Ningún producto coincide con los criterios de búsqueda.',
  'products.recipes.simple_products': 'Productos simples',
  'products.recipes.items_with_a_name_a_price_and_a_description':
    'Artículos con nombre, precio y descripción.',
  'products.recipes.products': 'Productos',
  'products.recipes.sell_goods_simple_items_or_clothing_that_comes_in_sizes_and_colors':
    'Venda bienes: artículos simples o ropa con tallas y colores.',
  'products.recipes.catalog': 'Catálogo',
  'products.recipes.products_ingredients_and_the_stock_you_hold':
    'Productos, ingredientes y existencias disponibles.',
  'products.recipes.what_you_sell_with_prices_and_details':
    'Lo que vende, con precios y detalles.',
  'products.recipes.clothing': 'Ropa',
  'products.recipes.products_that_come_in_sizes_and_colors_with_a_stock_keeping_unit_for_each_combination':
    'Productos con tallas y colores, con una unidad de inventario por combinación.',
  'products.recipes.ingredients': 'Ingredientes',
  'products.recipes.things_you_buy_in_to_make_what_you_sell_kept_as_products_of_the_material_kind_with_their_own_list':
    'Lo que compra para fabricar lo que vende, registrado como productos de tipo material con su propia lista.',
  'products.recipes.what_you_buy_to_make_what_you_sell_with_what_each_costs':
    'Lo que compra para fabricar lo que vende y su coste.',
  'products.recipes.ingredient': 'ingrediente',
  'products.live_list.filter_description':
    'Filtrar los productos cargados actualmente en esta vista del navegador',
  'products.live_list.create_description':
    'Crear un producto desde este formulario',
  'products.fields.product.name.description':
    'El nombre del producto, tal como lo ven los clientes.',
  'products.fields.product.description.description':
    'Una breve explicación de qué es el producto y para quién está pensado.',
  'products.fields.product.price.description':
    'El precio en unidades menores (centavos), por ejemplo 1999 para 19.99.',
  'products.fields.product.defaultsalestaxcodeid.description':
    'El código fiscal utilizado normalmente al vender este producto.',
  'products.fields.product.defaultpurchasetaxcodeid.description':
    'El código fiscal utilizado normalmente al comprar este producto.',
  'products.fields.product.stockcounted.description':
    'Desactívalo para mano de obra, servicios y cargos. Se venden como cualquier otro producto y no se cuentan existencias para ellos.',
  'products.fields.productvariant.productid.description':
    'El producto al que pertenece esta opción.',
  'products.fields.productvariant.axisname.description':
    'En qué varía el producto, por ejemplo talla o color.',
  'products.fields.productvariant.allowedvalues.description':
    'Los valores ofrecidos, por ejemplo S, M y L, guardados como lista JSON.',
  'products.fields.sku.productid.description':
    'El producto del que este artículo es una versión.',
  'products.fields.sku.code.description':
    'El código corto que identifica este artículo exacto, como un UPC o número de pieza.',
  'products.fields.sku.attributes.description':
    'Los valores de atributos de este artículo, como talla y color, guardados como JSON.',
  'products.count.products_one': '{count} producto',
  'products.count.products_other': '{count} productos',
};
