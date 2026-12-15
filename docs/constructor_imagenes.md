# «Actualiza las imágenes de los mazos» (constructor, artefacto f7eee71c-5703-463a-8d09-313ef071b350)

1. Volcar la colección `mazos` de la base de datos del artefacto a un fichero (db_list con as_file).
2. `python3 scripts/cb_eleg.py pedir <volcado>` → /tmp/el_pending.json (versiones elegidas sin imagen; se prefiere la impresión en español).
3. Añadir las líneas `id<TAB>url` que no estén ya en imagenes_grandes.zip a imagenes_grandes.txt y hacer push (workflow «Descargar imágenes»).
4. Bajar imagenes_grandes.zip de la release `imagenes`, extraer los jpg pendientes a una carpeta.
5. `python3 scripts/cb_eleg.py hacer <carpeta>` → cb/el/index.json y cb/el/N.json (lotes de 100 miniaturas 160x223 webp).
6. Publicar el/index.json y los lotes nuevos o cambiados en el artefacto.
