/**
 * El enlace del paciente en formato de PANTALLAS: el portal web (13/10/2026).
 *
 * Era `app/p/[token]/page.tsx`. Sigue siendo esa página y nada más —
 * `app/p/[token]/page.tsx` es su único llamador—; está como componente porque
 * durante unos días hubo un segundo formato que la reusaba.
 *
 * ── Lo que pasó con el chat (14/10/2026) ───────────────────────────────────
 *
 * `app/c/[token]/page.tsx` dibujaba ESTA máquina de pasos como burbujas. Se
 * veía como un chat y no lo era: los pasos del portal no son los del bot, así
 * que el paciente derivado desde WhatsApp se encontraba con un flujo distinto
 * del que venía teniendo, con el mismo aspecto. Ahora el chat tiene su propia
 * página y corre el motor conversacional de verdad — ver
 * `components/enlace/pagina-del-chat.tsx` y `lib/enlace/conversacion.ts`.
 *
 * Lo que las dos páginas SÍ comparten es lo que tiene que contestar igual en
 * las dos: las guardas de vigencia del enlace, en
 * `components/portal/pantalla-terminal.tsx`. Son los bordes que ya costaron
 * casos reales —el enlace vencido, el usado dos veces, el fuera de plazo— y
 * duplicarlos sería garantizar que un día se arregle uno y no el otro.
 *
 * `formato` quedó, acotado a "pantallas": es lo que el monitor usa para marcar
 * con qué interfaz se abrió el enlace. Está tipado así a propósito, para que
 * nadie vuelva a pasarle "chat" y renderice el híbrido sin darse cuenta.
 *
 * Se llega acá desde un botón de WhatsApp.
 *
 * ── Toda la E/S vive en esta página ────────────────────────────────────────
 *
 * Los componentes de abajo no consultan nada: reciben datos y dibujan. Hay dos
 * razones y ninguna es de estilo.
 *
 * La primera es de seguridad: el token se resuelve contra Redis y la agenda se
 * consulta con las credenciales de la clínica, todo del lado del servidor. Al
 * navegador le llega HTML ya armado. Si esto fuera una SPA consultando una API,
 * habría que exponer una API que devuelva turnos de pacientes — y protegerla
 * sería el problema del token otra vez, pero peor.
 *
 * La segunda es que con un solo lugar que hace E/S, el orden de las consultas
 * se lee de corrido y no hay forma de pedir la lista de profesionales para
 * después descubrir que ese cliente no deja elegir profesional.
 *
 * ── La cookie del dispositivo ──────────────────────────────────────────────
 *
 * En la primera apertura se genera un secreto y queda en una cookie; en las
 * siguientes se compara. NO bloquea: si no coincide, se deja pasar y se anota.
 * Bloquear dejaría afuera al paciente que tocó "abrir en Chrome" desde el
 * navegador interno de WhatsApp. Ese falso positivo cuesta más de lo que evita.
 */

import { cookies } from "next/headers"
import { randomBytes } from "crypto"
import { leerEnlace, guardarIdentidad } from "@/lib/portal/token"
import { resolverPorDNI } from "@/lib/portal/identidad"
import {
  decidirPaso,
  ofreceVerTodos,
  opcionesDeBusqueda,
  type TipoDeBusqueda,
} from "@/lib/portal/pasos"
import { marcaDelPortal } from "@/lib/portal/marca"
import { rutaDelFormato, type FormatoDelEnlace } from "@/lib/portal/token"
import { pantallaTerminal } from "@/components/portal/pantalla-terminal"

/** La cookie que ata el enlace al dispositivo que lo abrió primero. */
const COOKIE_DISPOSITIVO = "portal_dispositivo"

/**
 * El modo diagnóstico, encendido para esta ventana (30/10/2026).
 *
 * Dura dos horas y se apaga sola. Es una sesión de depuración, no una
 * preferencia: dejarla prendida un mes haría que la próxima vez que alguien
 * abra un enlace de prueba se encuentre el panel sin saber por qué.
 */
const COOKIE_DIAGNOSTICO = "portal_debug"
import { agendaParaReprogramar, agendaParaTurnoNuevo, turnosDeEjemplo } from "@/lib/portal/agenda"
import {
  obtenerEspecialidades,
  obtenerTodosLosProfesionales,
  obtenerTodasLasSedes,
} from "@/lib/api-tools/api-functions"
import { getWhatsAppConfigById } from "@/lib/db"
import { EnlaceDePaso } from "@/components/portal/enlace-de-paso"
import {
  Marco,
  Avance,
  Aviso,
  EncabezadoDelPaso,
  ResumenDeConfirmacion,
  ResumenDelTurno,
  Volver,
} from "@/components/portal/marco"
import { AnotarHito } from "@/components/portal/anotar-hito"
import { lineasDeContactoParaWeb, telefonoParaMensajes} from "@/lib/utils/escalation-contact"
import type { AnchoDelMarco } from "@/components/portal/marco"
import { ElegirFiltro } from "@/components/portal/elegir-filtro"
import { SelectorDeTurnos } from "@/components/portal/selector-de-turnos"
import { PedirDNI, DarseDeAlta, CorregirCobertura } from "@/components/portal/identificarse"
import { GestionarTurno } from "@/components/portal/gestionar-turno"
import { reemplazaElTurnoPrevio } from "@/lib/portal/vigencia"
import {
  correspondeOfrecerParticular,
  deudorParticular,
  ofreceTurnosParticulares,
} from "@/lib/portal/particular"
import { registroDelPortal, datosDeLaVisita } from "@/lib/portal/registro"
import { activarDiagnostico, crearDiagnostico, diagnosticoActual } from "@/lib/portal/diagnostico"
import { PanelDeDiagnostico } from "@/components/portal/panel-de-diagnostico"
import { getSession } from "@/lib/auth"

export async function PaginaDelEnlace({
  params,
  searchParams,
  formato,
}: {
  params: Promise<{ token: string }>
  /** Siempre "pantallas". Ver la cabecera: el chat tiene su propia página. */
  formato: Extract<FormatoDelEnlace, "pantallas">
  searchParams: Promise<{
    /** Volver a un paso anterior a propósito. Ver PASOS_REVISITABLES. */
    paso?: string
    /** Lo elegido en la pantalla de gestión del turno. */
    accion?: string
    sedeId?: string
    tipoBusqueda?: string
    especialidadId?: string
    profesionalId?: string
    sinFiltro?: string
    /** El paciente ya verificó sus datos. Ver `decidirPaso`. */
    verificado?: string
    /** Panel de diagnóstico. Ver `diagnostico` más abajo: no alcanza con pedirlo. */
    debug?: string
  }>
}) {
  const { token } = await params
  const filtrosCrudos = await searchParams
  const almacen = await cookies()

  let secreto = almacen.get(COOKIE_DISPOSITIVO)?.value
  let secretoNuevo: string | null = null
  if (!secreto) {
    secreto = randomBytes(16).toString("base64url")
    secretoNuevo = secreto
  }

  const lectura = await leerEnlace(token, secreto)

  // Las cuatro pantallas sin salida —enlace inexistente, vencido, ya
  // gestionado, fuera de plazo— viven en `pantallaTerminal`, compartidas con la
  // página del chat. Ver la cabecera de ese archivo.
  if (!lectura) {
    return (
      <>
        {pantallaTerminal({
          lectura: null,
          marca: marcaDelPortal(null),
          token,
          cookieNueva: secretoNuevo,
          nombreCookie: COOKIE_DISPOSITIVO,
          formato,
        })}
      </>
    )
  }

  const { contexto, estado, dispositivoDistinto } = lectura
  const config = await getWhatsAppConfigById(contexto.configId)
  const marca = marcaDelPortal(config)
  // El nombre para saludar sale del token cuando el bot ya lo conocía, y de lo
  // que el paciente cargó en el portal cuando no. Sólo el primero: "Hola,
  // Nicolas" y no "Hola, Nicolas DE SANTIAGO".
  const nombre = (contexto.pacienteNombre || contexto.identidad?.nombre)
    ?.trim()
    .split(/\s+/)[0]

  const terminal = pantallaTerminal({
    lectura,
    marca,
    token,
    cookieNueva: secretoNuevo,
    nombreCookie: COOKIE_DISPOSITIVO,
    formato,
  })
  if (terminal) return <>{terminal}</>

  if (dispositivoDistinto) {
    console.warn(`[PORTAL] ${contexto.phone} abrió su enlace desde otro dispositivo`)
  }

  /**
   * ── La ficha, para el paciente que ya venía identificado (1/12/2026) ────
   *
   * Reportado por Nicolás: pidiendo turno como paciente existente, el repaso
   * final no muestra la obra social.
   *
   * El portal consulta la ficha en UN solo lugar: cuando el paciente escribe
   * su DNI (`resolverPorDNI`, acción `dni`). Si el enlace ya trae el documento
   * —porque el bot reconoció al paciente, o porque el enlace se generó desde el
   * panel con un DNI— ese paso no ocurre nunca, y el portal se queda con lo
   * poco que viajó en el token.
   *
   * Lo que viaja no alcanza. El generador del panel manda el ID de la obra
   * social pero no su nombre; los enlaces del bot mandan lo que la conversación
   * supiera. Por eso la fila desaparece: no hay nombre que escribir.
   *
   * ── Y no es sólo la fila ──────────────────────────────────────────────
   *
   * `/api/portal/gestionar` reserva con `deudorId = identidad.obraSocialId ||
   * contexto.obraSocialId`. Cuando el token tampoco trae el id —el caso del
   * enlace emitido en una conversación que no habló de cobertura— el turno se
   * reserva SIN obra social. Esa ruta ya tiene un `console.warn` para avisarlo,
   * que es la prueba de que el agujero se conocía por sus consecuencias y no
   * por su causa.
   *
   * Se consulta una vez y se guarda en el token: a partir de ahí el resto del
   * flujo —el repaso, la verificación de datos, la corrección y la reserva—
   * lee lo mismo que si el paciente hubiera escrito su documento.
   */
  if (!contexto.identidad?.dni && contexto.pacienteDNI && contexto.clienteId) {
    try {
      const deLaFicha = await resolverPorDNI(contexto.clienteId, contexto.pacienteDNI)
      if (deLaFicha?.tieneFicha) {
        await guardarIdentidad(token, deLaFicha)
        contexto.identidad = { ...(contexto.identidad || {}), ...deLaFicha }
        console.log(
          `[PORTAL] Ficha resuelta desde el DNI del enlace para ${contexto.phone}: ` +
            `obra social "${deLaFicha.obraSocialNombre || "(sin nombre)"}"`,
        )
      } else {
        // No tiene ficha con ese documento. No se lo manda al alta desde acá:
        // el enlace lo emitió alguien que creía que sí la tenía, y la decisión
        // de registrarlo es del flujo, no de esta lectura.
        console.warn(
          `[PORTAL] El DNI del enlace de ${contexto.phone} no resolvió una ficha; ` +
            `se sigue con lo que trajo el token`,
        )
      }
    } catch (error) {
      // Una consulta que falla no puede dejar al paciente sin portal: sigue
      // con lo que haya, que es exactamente el comportamiento de antes.
      console.error("[PORTAL] No se pudo resolver la ficha desde el DNI del enlace:", error)
    }
  }

  const permisos = {
    porEspecialidad: config?.enableSearchBySpecialty,
    porProfesional: config?.enableSearchByProfessional,
    porCualquiera: config?.enableSearchByAnyDoctor,
  }
  const filtros: {
    accion?: string
    sedeId?: string
    sedeResuelta?: boolean
    tipoBusqueda?: TipoDeBusqueda
    especialidadId?: string
    profesionalId?: string
    sinFiltro: boolean
    verificado?: boolean
  } = {
    // La del query gana sobre la del token: si el paciente eligió otra sede,
    // eligió otra sede.
    accion: filtrosCrudos.accion,
    sedeId: filtrosCrudos.sedeId || contexto.sedeId,
    tipoBusqueda: filtrosCrudos.tipoBusqueda as TipoDeBusqueda | undefined,
    especialidadId: filtrosCrudos.especialidadId,
    profesionalId: filtrosCrudos.profesionalId,
    sinFiltro: filtrosCrudos.sinFiltro === "1",
    // El paciente ya dijo que sus datos están bien. Ver `decidirPaso`.
    verificado: filtrosCrudos.verificado === "1",
  }

  /**
   * Lo elegido hasta ahora, para arrastrarlo en los enlaces de los pasos
   * siguientes y en el "Volver".
   *
   * Sólo va lo que el paciente eligió EN el portal (`filtrosCrudos`), no lo que
   * venía en el token: si la sede la trajo el enlace, no tiene sentido
   * repetirla en la URL de cada paso.
   */
  const elegido: Record<string, string> = {}
  if (filtrosCrudos.sedeId) elegido.sedeId = filtrosCrudos.sedeId
  if (filtrosCrudos.tipoBusqueda) elegido.tipoBusqueda = filtrosCrudos.tipoBusqueda
  if (filtrosCrudos.especialidadId) elegido.especialidadId = filtrosCrudos.especialidadId
  // Se arrastra como un filtro más: `elegido` es lo que cada opción de la
  // lista se lleva al paso siguiente. Ver `urlCon`.
  if (filtrosCrudos.verificado === "1") elegido.verificado = "1"
  if (filtrosCrudos.debug === "1") elegido.debug = "1"

  /** La URL de este mismo enlace con un subconjunto de lo ya elegido. */
  const ruta = rutaDelFormato(formato)

  /** El "Volver" de arriba. `null` cuando no hay a dónde volver. */
  const volverArriba = (href: string | null | undefined) =>
    href ? <Volver href={href} /> : null
  const urlCon = (campos: Record<string, string>) => {
    // El modo diagnóstico se pega a TODA URL que arme la página (30/10/2026).
    //
    // Antes había que volver a escribir `?debug=1` en cada paso: alcanzaba
    // para ver la primera pantalla y se perdía al tocar cualquier opción, que
    // es justo cuando uno quiere seguir mirando. `urlCon` es por donde pasan
    // el "Volver" y los saltos a un paso concreto, así que acá cubre a todos
    // de una vez; lo que arman los componentes va por `elegido`, más abajo.
    const params = new URLSearchParams(campos)
    if (filtrosCrudos.debug === "1") params.set("debug", "1")
    const query = params.toString()
    return query ? `/${ruta}/${token}?${query}` : `/${ruta}/${token}`
  }

  /**
   * A dónde vuelve el "Volver", quitando el último filtro elegido.
   *
   * Los pasos son: sede → cómo buscar → (especialidad | profesional) →
   * horarios. Volver es sacar el último que se puso, y `decidirPaso` recalcula
   * la pantalla sola. Escribir la cadena una vez acá evita que cada paso
   * invente la suya — que es lo que había, y por eso dos pasos volvían a
   * lugares distintos desde la misma situación.
   *
   * `null` cuando no hay a dónde volver: el primer paso del portal.
   */
  const volverQuitando = (): string | null => {
    const quedan = { ...elegido }
    for (const campo of ["profesionalId", "especialidadId", "tipoBusqueda", "sedeId"]) {
      if (quedan[campo]) {
        delete quedan[campo]
        return urlCon(quedan)
      }
    }

    // ── Y de ahí para atrás, a los pasos de identidad ─────────────────────
    //
    // La cadena no terminaba acá por casualidad: `decidirPaso` sólo avanza, así
    // que sin un pedido explícito nunca vuelve a pedir el DNI. El que se
    // equivocó un dígito al darse de alta no tenía cómo arreglarlo y el turno
    // se reservaba con el DNI equivocado.
    //
    // Sólo se ofrece cuando hay algo que corregir: si al paciente lo reconoció
    // el bot, sus datos vienen de la ficha de la clínica y no se editan desde
    // acá — mandarlo a una pantalla que no cambia nada sería peor que no
    // ofrecerla.
    if (contexto.identidad?.tieneFicha === false) return urlCon({ paso: "registrar" })
    if (contexto.identidad?.dni) return urlCon({ paso: "pedir_dni" })

    return null
  }
  // ── Quién es el paciente ─────────────────────────────────────────────────
  //
  // Cuando el bot lo reconoció por su teléfono, el token ya trae DNI y obra
  // social y estos campos salen de ahí. Cuando no, `contexto.identidad` es lo
  // que el propio portal fue averiguando: primero el DNI, después la ficha (o
  // el alta). Se unifican acá para que el resto de la página no tenga que
  // preguntarse de dónde vino cada dato.
  const identidad = {
    dni: contexto.identidad?.dni || contexto.pacienteDNI,
    fichaConsultada: contexto.identidad?.fichaConsultada,
    // Si el token ya traía DNI es porque el bot encontró al paciente: tiene ficha.
    tieneFicha: contexto.identidad?.tieneFicha ?? (contexto.pacienteDNI ? true : undefined),
    nombre: contexto.identidad?.nombre,
    apellido: contexto.identidad?.apellido,
    email: contexto.identidad?.email,
    obraSocialId: contexto.identidad?.obraSocialId || contexto.obraSocialId,
    obraSocialNombre: contexto.identidad?.obraSocialNombre,
    obraSocialBloqueada: contexto.identidad?.obraSocialBloqueada,
  }

  // Lo que se muestra en el repaso previo a confirmar. El nombre completo, no
  // el de pila: acá el paciente está verificando que el turno quede a nombre de
  // quien corresponde, que es justo el caso del turno para un familiar.
  /**
   * A dónde va "Corregir mis datos" desde la pantalla de confirmación.
   *
   * `null` para el paciente que reconoció el bot: sus datos salen de la ficha
   * de la clínica y no se editan desde el portal.
   */
  /**
   * ── El enlace a corregir se lleva lo ya elegido (30/11/2026) ────────────
   *
   * Reportado por Nicolás: "queda bucleado luego de cambiar la obra social".
   * Y era cierto, por un motivo que el arreglo del 27/11 no alcanzaba a tapar.
   *
   * `urlCon(campos)` arma la URL con EXACTAMENTE los campos que se le pasan.
   * Con `urlCon({ paso: "corregir_cobertura" })`, el enlace que sale del repaso
   * final es `?paso=corregir_cobertura` a secas: la sede, el tipo de búsqueda y
   * la especialidad se pierden ANTES de llegar a la pantalla de corrección.
   *
   * Después, al guardar, el formulario conserva la query que encuentra —eso se
   * arregló el 27/11— pero ya no queda nada que conservar. El paciente corrige
   * su obra social y aparece en "¿A qué sede querés ir?". Si vuelve a recorrer
   * todo y vuelve a corregir, otra vez. Eso es el bucle.
   *
   * O sea que el arreglo de aquel día era correcto y estaba incompleto: miraba
   * el camino de vuelta y el dato se perdía en el de ida.
   */
  const corregirDatosEn =
    contexto.identidad?.tieneFicha === false
      ? urlCon({ ...elegido, paso: "registrar" })
      : identidad.dni
        ? urlCon({ ...elegido, paso: "corregir_cobertura" })
        : null

  /**
   * ── Qué dice el botón, según lo que el paciente puede cambiar
   *    (27/11/2026) ──────────────────────────────────────────────────────────
   *
   * Decía "Corregir mis datos" siempre, y para la mitad de los pacientes eso
   * es una promesa que no se puede cumplir.
   *
   * El que se dio de alta por el portal va a `registrar`, donde están sus
   * cuatro campos para editar: ahí "corregir mis datos" es exactamente lo que
   * pasa.
   *
   * El que YA tiene ficha iba a `pedir_dni`, y ahí lo único que podía cambiar
   * era el documento: reescribía el mismo DNI y aterrizaba donde estaba. Era el
   * reporte de Nicolás del 27/11, y la mitad del problema era ésta —el botón
   * decía algo distinto de lo que hacía—.
   *
   * Ahora va a `corregir_cobertura`, que es la pantalla donde sí puede cambiar
   * lo que `set_turno` acepta: la obra social y el número de afiliado. El
   * nombre, el apellido y el email siguen saliendo de la ficha de la clínica y
   * el portal no los edita, así que el botón nombra lo que sí se puede hacer en
   * vez de prometer "tus datos" en general.
   *
   * Para cambiar el DNI está "Volver" en el primer paso: es otra cosa —no es
   * corregir un dato suyo, es decir que es otra persona— y mezclar las dos en
   * un botón fue parte de lo que lo hacía confuso.
   */
  /**
   * La cobertura que conocemos, o la ausencia dicha en voz alta (1/12/2026).
   *
   * Antes, sin nombre la fila no aparecía, con este razonamiento: "con el id
   * solo no se puede escribir nada, y eso es mejor que mostrar un número".
   * Mostrar el número sigue siendo malo; lo que estaba mal era la conclusión.
   *
   * Una fila ausente no se lee como "falta este dato": se lee como que el tema
   * no existe. El paciente confirma un turno sin notar que va sin cobertura, y
   * se entera en el mostrador. Pedido de Nicolás: que la obra social se muestre
   * SIEMPRE y que se pueda corregir.
   *
   * Así que cuando no la tenemos, la fila lo dice. Es la misma idea que el
   * resto del portal ya aplica en otros lados: "no sé" tiene que verse distinto
   * de "no corresponde", nunca igual que el silencio.
   */
  const obraSocialConocida = identidad.obraSocialNombre || contexto.obraSocialNombre || undefined

  /**
   * "Corregir" supone que hay algo escrito. Cuando no figura ninguna cobertura,
   * el enlace invita a ponerla en vez de a arreglarla (1/12/2026): el paciente
   * que lee "No figura" y debajo "Corregir mi obra social" tiene que deducir
   * que ese enlace también sirve para cargarla.
   */
  const textoDeCorregir =
    contexto.identidad?.tieneFicha === false
      ? "Corregir mis datos"
      : obraSocialConocida
        ? "Corregir mi obra social"
        : "Indicar mi obra social"

  // Los mismos datos que muestra el bot antes de confirmar.
  //
  // Nombre y apellido van separados SÓLO cuando los tenemos separados —el
  // paciente que se dio de alta acá—. Cuando al paciente lo reconoció el bot
  // tenemos su nombre completo en una sola cadena y no se parte: "DE SANTIAGO,
  // Nicolas" partido por el primer espacio daría "DE" como apellido.
  const datosParaElResumen = {
    // Los nombres de pila cuando los tenemos separados —del alta o del
    // `Chatbot_Data`—; el nombre completo sólo como último recurso.
    nombre: identidad.nombre || contexto.pacienteNombres || contexto.pacienteNombre || undefined,
    apellido: identidad.apellido || contexto.pacienteApellido,
    dni: identidad.dni,
    obraSocial: obraSocialConocida || "No figura",
  }

  const clienteId = contexto.clienteId || ""

  // ── El panel de diagnóstico (28/10/2026) ─────────────────────────────────
  //
  // Muestra al pie lo que esta pantalla consultó y lo que le contestaron. Es
  // la mitad que el log no tiene: ahí están los parámetros, pero la respuesta
  // del proxy sólo se vuelca cuando vuelve vacía, y "volvió algo que no
  // esperábamos" es la otra mitad de los casos.
  //
  // Va ACÁ arriba, antes de la primera consulta: si se creara más abajo, las
  // que corren antes —las sedes, por ejemplo— no tendrían dónde anotar y el
  // panel mostraría un recorrido con agujeros, que es peor que no tenerlo.
  //
  // Pedirlo no alcanza. El enlace del portal es público para quien lo tenga y
  // esto muestra la ficha del paciente: hace falta además que el enlace sea de
  // prueba, o una sesión de super_admin en el mismo navegador. Un paciente que
  // le agregue `?debug=1` a su URL no ve nada.
  //
  // La sesión se consulta SÓLO si pidieron el panel: es una lectura más de
  // Redis y no tiene por qué pagarla cada paciente en cada paso.
  // Se enciende con `?debug=1` y QUEDA encendido: el parámetro se guarda en
  // una cookie y a partir de ahí no hace falta volver a escribirlo. `?debug=0`
  // lo apaga.
  //
  // La cookie, y no arrastrar el parámetro por la URL: eso último ya se
  // intentó y es frágil por diseño —hay dos mecanismos que arman URLs y una
  // pantalla que se olvide de uno rompe la cadena—. Con la cookie, el modo
  // depende del navegador y no de dónde estés parado.
  const apagarDiagnostico = filtrosCrudos.debug === "0"
  const pidenDiagnostico =
    !apagarDiagnostico &&
    (filtrosCrudos.debug === "1" || almacen.get(COOKIE_DIAGNOSTICO)?.value === "1")

  // El permiso se revalida en CADA pantalla, no sólo al encender. La cookie la
  // puede escribir cualquiera desde el navegador; lo que no puede falsificar
  // es la sesión del panel ni que el enlace sea de prueba.
  const puedeDiagnosticar =
    pidenDiagnostico &&
    (contexto.demo === true || (await getSession().catch(() => null))?.role === "super_admin")
  const diagnostico = puedeDiagnosticar ? crearDiagnostico() : undefined

  // Desde acá, toda consulta al sistema de la clínica queda registrada sola:
  // `fetchProxyApi` encuentra este recolector sin que nadie se lo pase.
  if (diagnostico) activarDiagnostico(diagnostico)

  /**
   * El deudor "Particular" de esta clínica, si corresponde ofrecerlo.
   *
   * Una función y no un valor: resolverlo cuesta una lectura de Redis y la
   * mayoría de los pasos del portal —el DNI, la sede, el alta— no lo
   * necesitan. Las dos pantallas que sí lo usan llaman a esto, así que la
   * regla —el switch del cliente, y que el paciente no sea ya particular— se
   * escribe una sola vez.
   */
  const resolverParticular = async () =>
    ofreceTurnosParticulares(config) ? await deudorParticular(clienteId).catch(() => null) : null

  // ── La sede se resuelve antes de decidir el paso (24/9/2026) ─────────────
  //
  // El bug que esto arregla: el bloque de la sede se resolvía DESPUÉS, y
  // cuando la clínica tenía una sola sede (o el proxy no devolvía ninguna) no
  // renderizaba nada y dejaba seguir. Pero `paso` ya valía "elegir_sede", así
  // que los `if` de tipo de búsqueda, especialidad y profesional —todos
  // comparados contra `paso`— daban falso, y la ejecución caía hasta el bloque
  // de horarios del final.
  //
  // Resultado: del DNI a elegir horario de una, salteando tres pasos. Lo que
  // falló no fue la lógica de `decidirPaso` sino calcularla con información
  // que todavía no estaba: hay que preguntarle a la clínica cuántas sedes
  // tiene antes de saber si hay algo que preguntar.
  let sedesParaElegir: Array<{ id: string; nombre: string; detalle?: string }> = []

  if (decidirPaso(contexto.intencion, permisos, filtros, identidad, filtrosCrudos.paso) === "elegir_sede") {
    const sedes = (await obtenerTodasLasSedes(clienteId).catch(() => null))?.sedes || []
    sedesParaElegir = sedes
      .map((sede: any) => ({
        id: String(sede?.Id ?? ""),
        nombre: String(sede?.Nombre_Completo ?? "").trim(),
        detalle: [sede?.Domicilio, sede?.Localidad].filter(Boolean).join(" — ") || undefined,
      }))
      .filter((o) => o.id && o.nombre)

    // Con una sola no se pregunta: se usa. Con ninguna tampoco, y se sigue sin
    // filtrar por sede — es lo que hacía el portal antes de este paso.
    if (sedesParaElegir.length === 1) {
      filtros.sedeId = sedesParaElegir[0].id
      filtros.sedeResuelta = true
    } else if (sedesParaElegir.length === 0) {
      filtros.sedeResuelta = true
    }
  }

  const paso = decidirPaso(contexto.intencion, permisos, filtros, identidad, filtrosCrudos.paso)

  // ── El recorrido queda en el log (26/10/2026) ─────────────────────────────
  //
  // Una línea por render, con el mismo formato que las de WhatsApp, para que
  // filtrar por el teléfono muestre el recorrido entero: el paciente aprieta un
  // botón en el chat, abre el enlace, elige sede, profesional y horario, y todo
  // eso se lee de corrido en vez de cortarse al salir de WhatsApp.
  //
  // Va DESPUÉS de resolver la identidad y los filtros a propósito: la línea
  // tiene que decir con qué datos se decidió el paso, que es lo que después
  // explica una agenda vacía o un turno sin obra social.
  const registro = registroDelPortal(contexto, paso)
  registro.info("Paso del portal", datosDeLaVisita({ token, contexto, identidad, filtros, formato }))

  if (pidenDiagnostico && !puedeDiagnosticar) {
    registro.warn("Se pidió el panel de diagnóstico sin permiso; se ignora")
  }

  // El aviso de prueba va arriba de todo y en todas las pantallas. Si alguien
  // abre este enlace sin saber qué es, tiene que enterarse antes de tocar nada.
  const avisoDemo = contexto.demo ? (
    <Aviso
      titulo="Enlace de prueba"
      detalle="Podés recorrer todas las pantallas. No se reserva ni se cancela ningún turno real."
      tono="atencion"
    />
  ) : null

  // `ancho` sólo lo pide el paso de agenda, donde el calendario y los horarios
  // van uno al lado del otro en pantallas grandes. Ver `Marco`.
  /** El envoltorio de cada paso. TODOS los pasos pasan por acá. */
  const marco = (hijos: React.ReactNode, ancho: AnchoDelMarco = "normal") => (
    <Marco
      marca={marca}
      cookieNueva={secretoNuevo}
      nombreCookie={COOKIE_DISPOSITIVO}
      // Encender y apagar el modo diagnóstico. `undefined` no toca nada: sin
      // esto, cada pantalla reescribiría la cookie y el reloj de las dos horas
      // no arrancaría nunca.
      diagnosticoEncendido={
        puedeDiagnosticar && filtrosCrudos.debug === "1" ? true : apagarDiagnostico ? false : undefined
      }
      ancho={ancho}
      token={token}
      formato={formato}
    >
      {avisoDemo}
      {hijos}
      {/* Al pie y en todas las pantallas: `marco` es el envoltorio por el que
          pasan los doce pasos, así que ponerlo acá evita tener que acordarse
          en cada uno. Se dibuja cuando ya corrieron las consultas, así que
          para este momento el recolector está completo. */}
      {diagnostico && (
        <PanelDeDiagnostico
          anotaciones={diagnostico.anotaciones}
          encabezado={{
            modo: filtrosCrudos.debug === "1" ? "encendido por ?debug=1" : "encendido por la cookie",
            paso,
            intencion: contexto.intencion,
            formato,
            demo: contexto.demo === true,
            filtros,
            identidad: {
              dni: identidad.dni ? String(identidad.dni).slice(0, 3) + "****" : "(no)",
              tieneFicha: identidad.tieneFicha ?? "(no se resolvió)",
              fichaConsultada: identidad.fichaConsultada ?? false,
              obraSocialId: identidad.obraSocialId || "(no)",
              obraSocialNombre: identidad.obraSocialNombre || "(no)",
              obraSocialBloqueada: identidad.obraSocialBloqueada ?? "(no se resolvió)",
            },
            permisos,
          }}
        />
      )}
    </Marco>
  )

  // El turno puede no ser para quien abrió el enlace: la opción 2 del menú es
  // "Solicitar turno para un familiar". Todo lo que se pida de acá en adelante
  // es de la persona que se va a atender, y los textos tienen que decirlo — si
  // dicen "tu DNI", el paciente carga el suyo y el turno queda a nombre
  // equivocado.
  const paraFamiliar = contexto.intencion === "familiar"

  // ── Decir quién sos ─────────────────────────────────────────────────────
  if (paso === "pedir_dni") {
    return marco(
      <>
        {/* SIN "Volver" (5/10/2026).
            
            Tenía uno que apuntaba a `urlCon({})`, o sea a la pantalla
            siguiente. Con el DNI ya resuelto eso era un bucle cerrado:
            desde la sede, "Volver" traía acá; desde acá, "Volver" devolvía a
            la sede. El paciente que quería corregir el documento rebotaba
            entre las dos pantallas sin llegar nunca a ningún lado.
            
            Este es el PRIMER paso del portal: no hay nada antes, así que no
            hay a dónde volver. La salida hacia adelante es el botón
            "Continuar" del formulario, que con el DNI sin cambios simplemente
            sigue. */}
        <EncabezadoDelPaso formato={formato} paso="pedir_dni" paraFamiliar={paraFamiliar} />
        <PedirDNI
          ruta={ruta}
          token={token}
          paraFamiliar={paraFamiliar}
          valorInicial={contexto.identidad?.dni}
        />
      </>,
    )
  }

  /**
   * ── Verificar los datos, antes de empezar a elegir (27/11/2026) ─────────
   *
   * Reusa el mismo `ResumenDeConfirmacion` del repaso final, con el bloque del
   * turno vacío: ése se oculta solo cuando no tiene nada. No es ahorro de
   * código —es que las dos pantallas muestran los mismos datos del paciente, y
   * con dos componentes se separan el día que alguien agregue un renglón en uno
   * de los dos.
   *
   * Los dos botones son los dos caminos y nada más: seguir, o corregir la obra
   * social. No lleva "Volver": atrás está la pantalla del DNI, y el paciente
   * que llegó acá ya se identificó.
   */
  if (paso === "verificar_datos") {
    return marco(
      <>
        <EncabezadoDelPaso formato={formato} paso="verificar_datos" paraFamiliar={paraFamiliar} />
        <ResumenDeConfirmacion paciente={datosParaElResumen} turno={{}} />
        {/* Un enlace y no un botón: estos pasos navegan por URL, así que el
            "atrás" del teléfono funciona y el clic sirve aunque el JavaScript
            no haya cargado. Las clases son las de `BotonPrimario` —no se
            importa el botón porque ése lleva `onClick`, no `href`—. */}
        {/* `...elegido` y no sólo el marcador: un enlace emitido por el bot
            puede traer la sede o el profesional puestos, y armar la URL desde
            cero los tiraría. Es el mismo descuido que causó el bucle de la
            corrección. */}
        <EnlaceDePaso
          href={urlCon({ ...elegido, verificado: "1" })}
          className="flex h-auto w-full items-center justify-center rounded-md bg-primary py-4 text-[17px] font-medium text-primary-foreground sm:mx-auto sm:max-w-sm sm:py-3.5 sm:text-base"
        >
          Sí, continuar
        </EnlaceDePaso>
        {/* El mismo texto que el del repaso final: son el mismo enlace en dos
            momentos, y decirlo distinto haría dudar de si hacen lo mismo. */}
        <EnlaceDePaso
          href={urlCon({ ...elegido, paso: "corregir_cobertura" })}
          className="mx-auto inline-flex items-center gap-2 text-[15px] text-muted-foreground underline"
        >
          {textoDeCorregir}
        </EnlaceDePaso>
      </>,
    )
  }

  /**
   * ── Tiene ficha y corrige su cobertura (27/11/2026) ────────────────────
   *
   * El único paso donde el paciente con ficha puede cambiar algo suyo. Lleva
   * "Volver" al repaso del turno, que es de donde viene: a diferencia del DNI
   * —que es el primer paso y no tiene atrás— acá el paciente ya recorrió todo
   * y puede querer salirse sin cambiar nada.
   */
  if (paso === "corregir_cobertura") {
    return marco(
      <>
        {volverArriba(urlCon({ ...elegido }))}
        <EncabezadoDelPaso formato={formato} paso="corregir_cobertura" paraFamiliar={paraFamiliar} />
        <CorregirCobertura
          ruta={ruta}
          token={token}
          valoresIniciales={{
            obraSocialId: identidad.obraSocialId,
            obraSocialNombre: identidad.obraSocialNombre,
          }}
        />
      </>,
    )
  }

  // ── No tiene ficha: alta ────────────────────────────────────────────────
  if (paso === "registrar") {
    return marco(
      <>
        {/* El paso anterior al alta es el DNI, no la sede (5/10/2026). Antes
            esto apuntaba a `urlCon({})` —hacia adelante— y el que se había
            equivocado un dígito no tenía cómo corregirlo: el único camino era
            completar un alta que sabía mal. */}
        {volverArriba(urlCon({ paso: "pedir_dni" }))}
        <EncabezadoDelPaso formato={formato} paso="registrar" paraFamiliar={paraFamiliar} />
        <DarseDeAlta ruta={ruta}
          token={token}
          dni={identidad.dni}
          paraFamiliar={paraFamiliar}
          valoresIniciales={contexto.identidad}
        />
      </>,
    )
  }

  // ── La obra social no saca turnos online ────────────────────────────────
  //
  // Se corta ACÁ, antes de mostrar un solo horario. Es la lección del caso
  // Zelmira: la paciente recorrió sede, profesional y especialidad completas
  // para enterarse recién al final de que su obra social no podía. Hacerle
  // elegir un turno que no va a poder sacar es peor que decírselo de entrada.
  if (paso === "derivar_obra_social") {
    const nombreOS = identidad.obraSocialNombre
    const telefonosDeDerivacion = lineasDeContactoParaWeb(telefonoParaMensajes(config))

    /**
     * De acá SÍ se puede volver (4/11/2026).
     *
     * ── Qué estaba mal ──────────────────────────────────────────────────
     *
     * Era la única pantalla sin salida. Y es justo la que más la necesita:
     * se llega por la obra social que figura en la ficha, y hay dos motivos
     * muy comunes para que ésa no sea la que corresponde — el paciente se
     * equivocó un dígito del DNI, o está sacando el turno desde el teléfono
     * de un familiar y el DNI que cargó es el del otro. En los dos casos el
     * portal le decía "llamá por teléfono" y le cerraba la puerta.
     *
     * ── Por qué no usa `volverQuitando` ─────────────────────────────────
     *
     * Porque ése empieza sacando filtros, y esta pantalla se decide ANTES de
     * los filtros: sacar uno devolvería a `decidirPaso` al mismo lugar y el
     * "Volver" parecería no hacer nada. Acá se va derecho al paso de
     * identidad, que es el único que puede cambiar el resultado.
     *
     * Funciona porque `decidirPaso` chequea el paso forzado ANTES de la obra
     * social bloqueada: ver `PASOS_REVISITABLES`. Sin ese orden, volver
     * rebotaría de nuevo a esta pantalla.
     */
    const volverACorregirLaIdentidad =
      identidad.tieneFicha === false ? urlCon({ paso: "registrar" }) : urlCon({ paso: "pedir_dni" })

    return marco(
      <>
        {volverArriba(volverACorregirLaIdentidad)}
        <Aviso
          tono="atencion"
          titulo={
            nombreOS
              ? `Los turnos de ${nombreOS} se gestionan por teléfono`
              : "Tu turno se gestiona por teléfono"
          }
          // El mismo bloque de contacto que manda el bot por WhatsApp
          // (1/10/2026). El `escalationPhoneNumber` de estas clínicas no es un
          // número suelto: es el 0800 y el WhatsApp de cada sede, una línea
          // por sede. Antes se interpolaba en medio de una oración —"comunicate
          // al {bloque} y te lo dan enseguida"— y quedaba ilegible.
          detalle={
            telefonosDeDerivacion.length > 0 ? (
              <>
                <p>Para sacarlo, comunicate con la clínica:</p>
                <div className="mt-2 space-y-0.5 font-medium text-foreground">
                  {telefonosDeDerivacion.map((linea, i) => (
                    <div key={i}>{linea}</div>
                  ))}
                </div>
              </>
            ) : (
              "Escribinos por WhatsApp y te pasamos el contacto de la clínica."
            )
          }
        />

        {/* Para qué sirve el "Volver" de arriba.
            Sin esto es un enlace que nadie toca: el paciente lee que su obra
            social no saca turnos online y no se le ocurre que el dato pueda
            estar mal. Los dos casos que nombra son los que de verdad pasan. */}
        <p className="text-[13px] text-muted-foreground">
          {identidad.tieneFicha === false
            ? "Si elegiste mal tu obra social, podés volver y corregirla."
            : "Si no es tu obra social, o estás sacando el turno para otra persona, podés volver y cargar otro DNI."}
        </p>
      </>,
    )
  }

  // ── Qué hacer con el turno ──────────────────────────────────────────────
  //
  // Las tres salidas juntas. Ver la nota de `GestionarTurno` sobre por qué
  // están en una sola pantalla y no en tres mensajes de WhatsApp.
  if (paso === "gestionar_turno") {
    return marco(
      <GestionarTurno
        token={token}
        turno={contexto.turno}
        nombre={nombre}
        urlParaReagendar={urlCon({ accion: "reagendar" })}
      />,
    )
  }

  // ── Reprogramar ─────────────────────────────────────────────────────────
  if (paso === "reprogramar") {
    const agenda = await agendaParaReprogramar({
      clienteId,
      phone: contexto.phone,
      sedeId: contexto.sedeId,
      profesionalId: contexto.turno?.profesionalId,
      profesionalNombre: contexto.turno?.profesional,
      pacienteDNI: contexto.pacienteDNI,
      obraSocialId: contexto.obraSocialId,
    })

    // En un enlace de prueba, si la agenda real vino vacía se muestran horarios
    // inventados para poder seguir probando — y se dice que lo son. Disimularlo
    // escondería justamente el dato de que la agenda no contestó.
    const usaEjemplos = contexto.demo === true && agenda.total === 0
    const dias = usaEjemplos ? turnosDeEjemplo() : agenda.dias
    const direcciones = dias.length > 0 ? await direccionesDeLasSedes(clienteId) : {}

    return marco(
      <>
        {usaEjemplos && (
          <Aviso
            titulo="Horarios de ejemplo"
            detalle="La agenda real no devolvió turnos disponibles, así que estos son inventados para poder seguir probando."
            tono="atencion"
          />
        )}
        {/* Pantalla vacía nunca (23/9/2026).
            Antes, con la agenda en cero el selector se dibujaba sin nada y el
            paciente se quedaba mirando un cuadro blanco. La compuerta de
            `permiteReprogramarOnline` evita que se llegue acá en el caso
            conocido, pero hay otros —la agenda se llenó entre el recordatorio
            y el clic— y el paciente merece una frase igual.
            Cuando el proxy explica por qué no hay turnos, se usa SU mensaje:
            sabe cosas que nosotros no. */}
        {dias.length === 0 && <AnotarHito token={token} hito="sin_horarios" formato={formato} />}

        {dias.length === 0 && (
          <Aviso
            tono="atencion"
            titulo="No hay horarios para reprogramar"
            detalle={
              mensajeSinTurnos(agenda.infoSinTurnos) ||
              "Puede que se hayan ocupado. Escribinos por WhatsApp y te ayudamos."
            }
          />
        )}

        {dias.length > 0 && (
          <SelectorDeTurnos
            token={token}
            formato={formato}
            dias={dias}
            paciente={datosParaElResumen}
            corregirDatosEn={corregirDatosEn}
          textoDeCorregir={textoDeCorregir}
            etiquetaConfirmar="Confirmar el cambio"
            accion="cambiar"
            reemplazaA={contexto.turno}
            profesionalFijo={
              agenda.filtradoPorProfesional ? agenda.profesionalNombre : undefined
            }
            ocultarProfesional={config?.ocultarNombreDeProfesionales === true}
            direccionesPorSede={direcciones}
            // Va adentro y no acá arriba porque tiene que irse cuando el
            // paciente pasa al repaso: el turno viejo y "elegí el nuevo
            // horario" son de ESTA pantalla, no de las tres.
            encabezado={
              <>
                {/* El turno actual va PRIMERO (28/9/2026).
                    El orden de arriba abajo es el de la pregunta que el
                    paciente se hace: "¿cuál es el turno que tengo?" y recién
                    después "¿cuál elijo?". Con el título arriba, la tarjeta
                    quedaba entre la instrucción y el calendario, partiendo en
                    dos lo que hay que hacer. */}
                {contexto.turno && (
                  <ResumenDelTurno
                    turno={contexto.turno}
                    titulo="Tu turno actual"
                    detalle="Éste es el turno que vas a reemplazar. Verificá que sea el correcto antes de elegir el nuevo."
                  />
                )}

                {/* Sin "Hola, Nicolas": el saludo iba cuando el título era lo
                    primero de la pantalla. Ahora llega después de la tarjeta
                    del turno, donde ya quedó claro de qué se trata, y un
                    saludo a mitad de camino suena a que la página empezó dos
                    veces. */}
                <EncabezadoDelPaso formato={formato} paso="reprogramar" />

                {/* Si no se pudo identificar al profesional se ofrecen turnos
                    de la sede, y hay que decirlo: el paciente asume que ve los
                    de su médico. */}
                {!agenda.filtradoPorProfesional && agenda.total > 0 && contexto.turno?.profesional && (
                  <Aviso
                    titulo="Estos son todos los horarios de la sede"
                    detalle={`No pudimos filtrar sólo por ${contexto.turno.profesional}. Mirá el profesional antes de confirmar.`}
                    tono="atencion"
                  />
                )}

                {agenda.filtradoPorProfesional && agenda.profesionalNombre && (
                  <Aviso
                    tono="neutro"
                    titulo={`Horarios disponibles con ${agenda.profesionalNombre}.`}
                  />
                )}
              </>
            }
          />
        )}
      </>,
      "amplio",
    )
  }

  // ── Elegir sede ─────────────────────────────────────────────────────────
  //
  // La lista ya se trajo más arriba: acá sólo se muestra. Separar "averiguar"
  // de "mostrar" es lo que evita el bug de calcular el paso con datos que
  // todavía no existían.
  if (paso === "elegir_sede") {
    return marco(
      <>
        {volverArriba(volverQuitando())}
        <EncabezadoDelPaso formato={formato} paso="elegir_sede" />
        {/* `conservar` faltaba (16/12/2026). Sin él, tocar una sede armaba la
            URL con `sedeId` y NADA más: se perdía el `verificado=1`, y
            `decidirPaso` devolvía al paciente a la pantalla de verificar los
            datos que acababa de confirmar. Reportado por Nicolás —"me vuelve a
            mostrar el paso de confirmación una vez más"— y de ahí que a la
            segunda anduviera: para entonces la sede ya viajaba en `elegido`
            junto con el `verificado`. */}
        <ElegirFiltro
          ruta={ruta}
          token={token}
          campo="sedeId"
          opciones={sedesParaElegir}
          conservar={elegido}
        />
      </>,
    )
  }

  // ── Cómo querés buscar ──────────────────────────────────────────────────
  //
  // Las tres opciones del bot, con los mismos nombres. Son caminos
  // alternativos: elegir una lleva directo a los horarios filtrados por ella,
  // no a otro filtro encima.
  if (paso === "elegir_tipo_busqueda") {
    const opciones = opcionesDeBusqueda(permisos).map((o) => ({
      id: o.id,
      nombre: o.nombre,
      detalle: o.detalle,
    }))

    return marco(
      <>
        {volverArriba(volverQuitando())}
        {/* El saludo va una sola vez, en la banda de arriba con el nombre de
            la clínica. Repetirlo en cada título hacía que todas las pantallas
            parecieran la primera. */}
        <EncabezadoDelPaso formato={formato} paso="elegir_tipo_busqueda" />
        <ElegirFiltro
          // `ruta` faltaba (30/10/2026). Sin esto, con el formato de chat las
          // tres opciones de esta pantalla llevaban a `/p/` —el componente cae
          // a "p" por omisión— y el paciente salía del chat sin tocar nada
          // raro. Es la misma omisión que ya se había corregido en las otras
          // listas.
          ruta={ruta}
          token={token}
          campo="tipoBusqueda"
          opciones={opciones}
          // `elegido` y no sólo la sede: trae lo mismo, más el `?debug=1`
          // cuando está puesto. Ver `urlCon`.
          conservar={elegido}
        />
      </>,
    )
  }

  // ── Elegir especialidad ─────────────────────────────────────────────────
  if (paso === "elegir_especialidad") {
    const opciones = normalizarOpciones(await obtenerEspecialidades(clienteId).catch(() => null), "especialidades")

    // Sin especialidades no se frena al paciente en una pantalla vacía: se
    // salta al paso siguiente con un enlace que ya trae el `sinFiltro`.
    if (opciones.length > 0) {
      return marco(
        <>
          {volverArriba(volverQuitando())}
          <EncabezadoDelPaso formato={formato} paso="elegir_especialidad" />
          <ElegirFiltro ruta={ruta} token={token} campo="especialidadId" opciones={opciones} conservar={elegido} />
          {ofreceVerTodos(permisos) && (
            <VerTodos token={token} ruta={ruta} etiqueta="Ver todos los horarios" conservar={elegido} />
          )}
        </>,
      )
    }
  }

  // ── Elegir profesional ──────────────────────────────────────────────────
  //
  // Antes esta condición incluía `paso === "elegir_especialidad"`, para que
  // cuando no hubiera especialidades se cayera acá. Con los tipos de búsqueda
  // eso ya no corresponde: quien eligió "por especialidad" y se encuentra con
  // que no hay ninguna cargada no quiere elegir un profesional — quiere ver
  // los horarios. El salto ahora lo hace el bloque de especialidad.
  if (paso === "elegir_profesional") {
    // ── El directorio, filtrado por la sede elegida (30/10/2026) ─────────
    //
    // Antes se pedía con `{}` y volvía el padrón completo del cliente. En una
    // clínica con seis sedes el paciente veía cien profesionales, casi todos
    // de otra sede, en gris y con el cartel "Sin turnos disponibles por
    // ahora" — que además es falso: su médico sí tiene turnos, en otro lado.
    const respuestaProfesionales = await obtenerTodosLosProfesionales(
      clienteId,
      true,
      filtros.sedeId,
    ).catch(() => null)

    const listaDeProfesionales = normalizarOpciones(respuestaProfesionales, "profesionales")

    /**
     * ¿La lista que volvió es de ESTA sede, o el padrón completo del cliente?
     *
     * Lo dice `obtenerTodosLosProfesionales`, que reintenta sin filtro cuando
     * el proxy devuelve cero con `Sede_Id`. Es la diferencia entre "figura en
     * la lista, entonces atiende acá" y "figura en la lista, que no dice nada".
     */
    const listaFiltradaPorSede = (respuestaProfesionales as any)?.filtradaPorSede === true

    /**
     * Los que la clínica marca como "sin turnos online".
     *
     * Viene en el mismo payload, en `Turnos_Online_Disponibles`, y lo estábamos
     * ignorando: ALDERETE, ARAUJO y varios más llegaban con "0" y se ofrecían
     * igual. Es la clínica diciendo que por este medio no se les saca turno;
     * ofrecerlos es ofrecer algo que no se puede completar.
     */
    const sinTurnosOnline = new Set(
      (Array.isArray((respuestaProfesionales as any)?.datos)
        ? ((respuestaProfesionales as any).datos as any[])
        : []
      )
        .filter((p) => {
          const v = p?.Turnos_Online_Disponibles ?? p?.turnos_online_disponibles
          // Sólo un "0"/"No" explícito excluye. Si el campo no viene, se deja
          // pasar: un proxy que deje de mandarlo no puede vaciar la lista.
          return String(v) === "0" || String(p?.Turnos_Online_Texto ?? "").trim().toLowerCase() === "no"
        })
        .map((p) => String(p?.Id ?? p?.id ?? ""))
        .filter(Boolean),
    )

    // ── Quién tiene agenda de verdad (30/9/2026) ─────────────────────────
    //
    // La lista de arriba es el directorio de la clínica: están todos, tengan
    // turnos o no. Elegir a uno sin agenda llevaba a una pantalla con dos
    // mensajes de error encadenados —"no encontramos horarios con esos
    // filtros" y "no hay horarios disponibles"—. El portal le ofrecía algo
    // que ya sabía que no iba a funcionar.
    //
    // La disponibilidad sale de UNA consulta de agenda sin filtrar por
    // profesional: los turnos traen su `profesionalId`, así que el conjunto
    // de los que aparecen es el de los que tienen algo en los próximos 60
    // días. Es la misma consulta que se hace un paso después si el paciente
    // elige "cualquier profesional", así que no es una llamada de más en el
    // camino, es la misma adelantada.
    //
    // Ante un fallo se deja TODO habilitado. Deshabilitar por no haber
    // podido preguntar sería bloquear al paciente por un problema nuestro;
    // que toque y se encuentre con el mensaje de siempre es menos malo.
    // ── La segunda consulta: ¿y de forma particular? (27/10/2026) ─────────
    //
    // Con una sola consulta —la de arriba, filtrada por la obra social del
    // paciente— "no tiene agenda" y "tiene agenda pero no atiende tu obra
    // social" son el mismo cero, y las dos terminaban en "Sin turnos
    // disponibles por ahora". En la segunda situación el paciente sí se podía
    // atender, pagando la consulta, y el portal se lo escondía.
    //
    // Así que se pregunta otra vez con el deudor Particular de esta clínica.
    // Las dos salen juntas: es una consulta más, no un paso más de espera.
    //
    // No se hace si la clínica no tiene un deudor "PARTICULAR" (ahí
    // `deudorParticular` devuelve null y todo queda como estaba), ni si el
    // paciente YA es particular —decirle que su obra social no es aceptada
    // sería falso—.
    const particular = await resolverParticular()
    const ofrecerParticular = correspondeOfrecerParticular(identidad.obraSocialId, particular)

    const [agendaParaSaberQuienTiene, agendaParticular] =
      listaDeProfesionales.length > 0
        ? await Promise.all([
            agendaParaTurnoNuevo({
              clienteId,
              phone: contexto.phone,
              sedeId: filtros.sedeId,
              especialidadId: filtros.especialidadId,
              pacienteDNI: identidad.dni,
              tieneFicha: identidad.tieneFicha === true,
              obraSocialId: identidad.obraSocialId,
            }).catch(() => null),
            ofrecerParticular
              ? agendaParaTurnoNuevo({
                  clienteId,
                  phone: contexto.phone,
                  sedeId: filtros.sedeId,
                  especialidadId: filtros.especialidadId,
                  pacienteDNI: identidad.dni,
                  tieneFicha: identidad.tieneFicha === true,
                  obraSocialId: particular!.id,
                }).catch(() => null)
              : Promise.resolve(null),
          ])
        : [null, null]

    /**
     * Quién tiene agenda en esta sede, CON su nombre (4/11/2026).
     *
     * ── Por qué la agenda y no el directorio ─────────────────────────────
     *
     * Porque el directorio y la agenda de la misma sede no coinciden, y está
     * medido: en Callao, `get_profesionales` con `Sede_Id` devolvió 50
     * profesionales y `get_turnos` con el MISMO `Sede_Id` devolvió turnos de
     * 15, de los cuales sólo 4 figuraban en esos 50. Once profesionales que
     * atienden ahí no estaban en la lista de la sede.
     *
     * O sea que el directorio no sirve para decidir quién atiende en esta
     * sede: ni incluye a todos los que atienden, ni excluye a los que no.
     *
     * La agenda sí: cada turno trae `Sede_Id`, `Profesional_Id` y
     * `Profesional_Nombre`, y esa consulta filtra por sede correctamente —se
     * ve en el panel de diagnóstico, todos los turnos vuelven con
     * `Sede_Nombre: "SALUD OCULAR CALLAO"`—. Es la misma consulta que ya se
     * hacía para saber quién tenía huecos, así que no cuesta nada más: lo que
     * se hace ahora es además quedarse con el nombre.
     */
    const profesionalesDe = (
      agenda: {
        dias?: { turnos: { profesionalId?: string; profesionalNombre?: string; especialidad?: string }[] }[]
      } | null,
    ) => {
      const mapa = new Map<string, { nombre: string; especialidad?: string }>()
      for (const dia of agenda?.dias || []) {
        for (const t of dia.turnos) {
          const id = String(t.profesionalId || "")
          if (!id || mapa.has(id)) continue
          mapa.set(id, { nombre: String(t.profesionalNombre || "").trim(), especialidad: t.especialidad })
        }
      }
      return mapa
    }

    const agendaDeLaObraSocial = profesionalesDe(agendaParaSaberQuienTiene)
    const agendaDeParticular = profesionalesDe(agendaParticular)
    const conAgenda = new Set(agendaDeLaObraSocial.keys())
    const conParticular = new Set(agendaDeParticular.keys())


    /**
     * La lista se arma desde la AGENDA, no desde el directorio (4/11/2026).
     *
     * ── Lo que se midió ──────────────────────────────────────────────────
     *
     * En Callao: 50 profesionales en `get_profesionales?Sede_Id=…`, 15 con
     * turnos en `get_turnos?Sede_Id=…` (el mismo id de sede), y sólo 4 en
     * común. El directorio omitía a once que atienden ahí e incluía a treinta
     * y uno que no.
     *
     * Con el armado anterior —recorrer el directorio y marcar— eso daba 35
     * nombres en pantalla de los cuales 31 estaban apagados diciendo "sus
     * turnos se gestionan por otra vía", y los once que sí tenían horarios no
     * aparecían. El paciente no podía elegir a su médico aunque tuviera turno
     * libre.
     *
     * Ahora la fuente es la agenda: quien tiene un hueco en esta sede se
     * ofrece, con el nombre que viene en el turno. El directorio pasa a ser lo
     * que es —una lista de nombres y especialidades— y se usa sólo para
     * mejorar el nombre y para los dos casos de abajo.
     */
    const porNombre = (a: { nombre: string }, b: { nombre: string }) =>
      a.nombre.localeCompare(b.nombre, "es")

    /** El directorio, indexado, para completar nombre y especialidad. */
    const delDirectorio = new Map(listaDeProfesionales.map((o) => [String(o.id), o]))

    /**
     * ¿El directorio es de ESTA sede?
     *
     * No se le cree porque haya devuelto algo: se verifica contra la agenda.
     * Si omite a alguien que demostrablemente atiende acá —tiene un turno con
     * este `Sede_Id`— entonces no es la lista de esta sede, y no se puede usar
     * para afirmar nada sobre quién atiende dónde.
     *
     * Es la única forma de distinguir "el proxy filtró" de "el proxy aceptó el
     * parámetro y lo ignoró", que es lo que estaba pasando: la llamada volvía
     * 200 con 50 profesionales y parecía haber funcionado.
     */
    const conHuecosEnLaSede = new Set([...conAgenda, ...conParticular])
    const faltanEnElDirectorio = [...conHuecosEnLaSede].filter((id) => !delDirectorio.has(id))
    const directorioEsDeLaSede =
      listaFiltradaPorSede && conHuecosEnLaSede.size > 0 && faltanEnElDirectorio.length === 0

    const opciones: Array<{ id: string; nombre: string; detalle?: string; deshabilitada?: boolean }> = []

    // ── 1 · los que tienen agenda en esta sede ───────────────────────────
    const conAgendaOrdenados = [...agendaDeLaObraSocial.entries()]
      .map(([id, datos]) => ({
        id,
        // El nombre del directorio gana cuando está: es el que la clínica usa
        // en su propio sistema. El de la agenda es el respaldo, y es el que
        // rescata a los once que el directorio no trae.
        nombre: delDirectorio.get(id)?.nombre || datos.nombre || id,
      }))
      .filter((o) => o.nombre && o.nombre !== o.id)
      .sort(porNombre)
    opciones.push(...conAgendaOrdenados)

    // ── 2 · los que sólo tienen huecos de forma particular ───────────────
    const soloParticularOrdenados = [...agendaDeParticular.entries()]
      .filter(([id]) => !conAgenda.has(id))
      .map(([id, datos]) => ({
        id,
        nombre: delDirectorio.get(id)?.nombre || datos.nombre || id,
        detalle: "Sólo de forma particular",
      }))
      .filter((o) => o.nombre && o.nombre !== o.id)
      .sort(porNombre)
    opciones.push(...soloParticularOrdenados)

    /**
     * ── 3 · los que la clínica no da por este medio ───────────────────────
     *
     * `Turnos_Online_Disponibles: "0"` es la clínica diciendo que a ése no se
     * le saca turno por acá. Mostrarlo apagado con el motivo es útil —el
     * paciente que busca a su médico ve que existe y por qué no puede— y es lo
     * que se decidió en octubre.
     *
     * Pero sólo tiene sentido si sabemos que es de esta sede. Con el
     * directorio desalineado de la agenda, mostrarlos es llenar la pantalla
     * con treinta y un nombres de otras sucursales entre los que hay que
     * encontrar los que sirven. Mientras el proxy no filtre de verdad, no se
     * muestran.
     */
    if (directorioEsDeLaSede) {
      const apagados = listaDeProfesionales
        .filter((o) => sinTurnosOnline.has(String(o.id)) && !conHuecosEnLaSede.has(String(o.id)))
        .map((o) => ({ ...o, deshabilitada: true, detalle: "Sus turnos se gestionan por otra vía" }))
        .sort(porNombre)
      opciones.push(...apagados)
    }

    /**
     * ── 4 · y si no sabemos nada, se ofrece todo ──────────────────────────
     *
     * Las dos consultas de agenda volvieron vacías. Pudo ser que la sede no
     * tenga turnos, o un problema nuestro, y desde acá no se distingue.
     * Ocultar a todos dejaría al paciente con una lista vacía por algo que
     * quizás es nuestra culpa; que toque y lea el mensaje de la pantalla
     * siguiente es mucho menos malo.
     */
    if (conHuecosEnLaSede.size === 0) {
      opciones.length = 0
      opciones.push(
        ...listaDeProfesionales
          .map((o) =>
            sinTurnosOnline.has(String(o.id))
              ? { ...o, deshabilitada: true, detalle: "Sus turnos se gestionan por otra vía" }
              : o,
          )
          .sort(porNombre),
      )
    }

    /**
     * Cómo quedó la lista, y de dónde salió cada nombre.
     *
     * Lo que importa de esta anotación es `elDirectorioCoincideConLaAgenda`:
     * es la que destapó el problema de Callao —50 en el directorio, 15 con
     * turnos, 4 en común— y es el número que hay que mirar si la pantalla
     * vuelve a mostrar gente de otra sede. Sin él, la llamada a
     * `get_profesionales` parecía haber funcionado: 200, 50 resultados.
     */
    diagnosticoActual()?.anotar({
      titulo: "lista de profesionales",
      resumen:
        `${opciones.length} en pantalla ` +
        `(${conAgenda.size} con agenda, ${soloParticularOrdenados.length} sólo particular` +
        (directorioEsDeLaSede ? `, ${opciones.length - conAgenda.size - soloParticularOrdenados.length} apagados` : "") +
        `) · el directorio traía ${listaDeProfesionales.length}`,
      crudo: {
        sedeElegida: filtros.sedeId || "(ninguna)",
        deDondeSaleLaLista:
          conHuecosEnLaSede.size > 0
            ? "de la agenda de esta sede"
            : "del directorio completo (las dos agendas volvieron vacías)",
        enElDirectorio: listaDeProfesionales.length,
        conAgendaEnEstaSede: conAgenda.size,
        soloParticularEnEstaSede: soloParticularOrdenados.length,
        marcadosSinTurnosOnline: sinTurnosOnline.size,
        // El cruce que decide todo. Si faltan, el directorio NO es de esta
        // sede, por más que la llamada haya traído resultados.
        elDirectorioCoincideConLaAgenda: directorioEsDeLaSede,
        conHuecosQueElDirectorioNoTrae: faltanEnElDirectorio.length,
        ejemplosQueFaltaban: faltanEnElDirectorio.slice(0, 5).map((id) => ({
          id,
          nombre: agendaDeLaObraSocial.get(id)?.nombre || agendaDeParticular.get(id)?.nombre || "(sin nombre)",
        })),
        apagadosMostrados: directorioEsDeLaSede
          ? opciones.filter((o) => o.deshabilitada).length
          : `0 (${sinTurnosOnline.size} ocultos: el directorio no está filtrado por sede)`,
      },
    })

    // Nadie tiene agenda: se dice acá, no después de hacerlo elegir. La
    // consulta tiene que haber funcionado —si falló, `agendaParaSaberQuienTiene`
    // es null y no se afirma nada—, y el modo demo se saltea porque ahí la
    // agenda real está vacía a propósito y los horarios son inventados.
    if (
      !contexto.demo &&
      agendaParaSaberQuienTiene &&
      agendaParaSaberQuienTiene.total === 0 &&
      conAgenda.size === 0 &&
      // Y tampoco hay nada particular (27/10/2026). Sin esta línea, una
      // clínica donde ningún profesional atiende la obra social del paciente
      // pero varios tienen horarios particulares le diría "no hay turnos" y
      // no llegaría a ver la lista que acabamos de construir.
      conParticular.size === 0
    ) {
      const volverA = volverQuitando()
      return marco(
        <>
          {volverArriba(volverA)}
          <Avance actual="Elegir" />
          <Aviso
            tono="atencion"
            titulo="No hay turnos disponibles por ahora"
            detalle={
              mensajeSinTurnos(agendaParaSaberQuienTiene.infoSinTurnos) ||
              "Ningún profesional tiene horarios en los próximos 60 días. Escribinos por WhatsApp y buscamos una alternativa."
            }
          />
        </>,
      )
    }

    if (opciones.length > 0) {
      // Se conserva TODO lo elegido, no sólo la especialidad: antes la sede
      // elegida se perdía al pasar a este paso y la agenda volvía a buscarse
      // sin ella.
      const conservar = elegido
      const volverA = volverQuitando()
      return marco(
        <>
          {volverArriba(volverA)}
          <EncabezadoDelPaso formato={formato} paso="elegir_profesional" />
          <ElegirFiltro ruta={ruta} token={token} campo="profesionalId" opciones={opciones} conservar={conservar} />
          {/* "Cualquier profesional" y no "Me da igual el profesional": es la
              misma opción que la del paso anterior y tiene que llamarse igual,
              y además "me da igual" suena a resignación cuando en realidad es
              la vía más rápida al turno más próximo. */}
          {ofreceVerTodos(permisos) && (
            <VerTodos
              token={token}
              ruta={ruta}
              etiqueta="Cualquier profesional"
              detalle="Para ver los turnos más próximos disponibles"
              conservar={conservar}
            />
          )}
        </>,
      )
    }
  }

  // ── Elegir horario ──────────────────────────────────────────────────────
  // ── Los horarios que la obra social no cubre (27/10/2026) ────────────────
  //
  // La agenda se pide con las dos coberturas y vuelve fusionada: los huecos
  // que sólo existen bajo Particular llegan marcados con `soloParticular`.
  // Sirve igual para los tres flujos —un profesional, por especialidad y
  // cualquiera—, que es lo que no se podía hacer decidiéndolo por pantalla.
  //
  // `null` si la clínica no tiene ese deudor, y entonces no se fusiona nada:
  // esa clínica ve exactamente lo que veía antes.
  const particularDelTurno = await resolverParticular()
  const ofrecerParticularEnLaAgenda = correspondeOfrecerParticular(
    identidad.obraSocialId,
    particularDelTurno,
  )

  const agendaNueva = await agendaParaTurnoNuevo({
    clienteId,
    phone: contexto.phone,
    // La sede ELEGIDA, no la del token. Esto decía `contexto.sedeId`: el
    // paciente elegía una sede y la búsqueda salía con otra (o con ninguna).
    // El paso se veía y no servía para nada.
    sedeId: filtros.sedeId,
    profesionalId: filtros.profesionalId,
    especialidadId: filtros.especialidadId,
    // Del contexto unificado, no del token: un paciente que se identificó en
    // el portal tiene su DNI y su obra social sólo acá.
    pacienteDNI: identidad.dni,
    tieneFicha: identidad.tieneFicha === true,
    obraSocialId: identidad.obraSocialId,
    particularId: ofrecerParticularEnLaAgenda ? particularDelTurno!.id : undefined,
  })

  /**
   * Todos los horarios que se están mostrando son particulares.
   *
   * Es lo que pasa cuando el paciente eligió un profesional que no atiende su
   * obra social: la consulta con su cobertura vuelve vacía y lo único que hay
   * es particular. Ahí conviene decirlo UNA vez arriba en vez de repetir la
   * marca en cada uno de los treinta horarios.
   *
   * Se deduce de la agenda y no de la URL: el que decide es el resultado.
   */
  const todosParticulares =
    agendaNueva.total > 0 && agendaNueva.dias.every((d) => d.turnos.every((t) => t.soloParticular))

  const conEjemplos = contexto.demo === true && agendaNueva.total === 0
  const diasNuevos = conEjemplos ? turnosDeEjemplo() : agendaNueva.dias
  const direccionesNuevo = diasNuevos.length > 0 ? await direccionesDeLasSedes(clienteId) : {}

  // ── Con quién son estos horarios (30/9/2026) ──────────────────────────────
  //
  // `agendaNueva.profesionalNombre` sólo viene cuando la agenda resolvió al
  // profesional por nombre. Cuando el filtro llegó por `profesionalId` —que es
  // lo que pasa al venir del enlace de "reagendar con el mismo profesional"—
  // el id está pero el nombre no, y la pantalla terminaba diciendo "Horarios
  // disponibles." a secas.
  //
  // El nombre está en los turnos. Se usa sólo si TODOS son del mismo: si hay
  // varios, afirmar uno sería mentir, y ahí el nombre va al lado de cada
  // horario, que es donde sirve.
  const profesionalesEnAgenda = new Set(
    diasNuevos.flatMap((d) => d.turnos.map((t) => t.profesionalNombre)).filter(Boolean),
  )
  const profesionalDeLaAgenda =
    agendaNueva.profesionalNombre ||
    (profesionalesEnAgenda.size === 1 ? [...profesionalesEnAgenda][0] : undefined)

  /**
   * ── Una sola frase cuando no hay horarios (26/10/2026) ───────────────────
   *
   * Acá se dibujaban las dos: el aviso de esta pantalla ("No encontramos
   * horarios con esos filtros") y, abajo, el del propio SelectorDeTurnos ("No
   * hay horarios disponibles — No encontramos turnos en los próximos días"),
   * porque el selector se renderizaba igual con la lista vacía. El paciente
   * leía dos carteles que decían lo mismo con distintas palabras y le daban
   * consejos distintos.
   *
   * Peor: los dos anotaban el hito `sin_horarios`, así que cada pantalla vacía
   * contaba doble en el monitoreo.
   *
   * La rama de reprogramar ya hacía lo correcto —`dias.length > 0 &&
   * <SelectorDeTurnos>`— y además usaba el mensaje del proxy. Esta rama se
   * había quedado atrás. Ahora hacen lo mismo.
   */
  const sinHorarios = agendaNueva.total === 0 && !conEjemplos

  const encabezadoDeLosHorarios = (
    <>
      {volverArriba(volverQuitando())}
      <EncabezadoDelPaso formato={formato} paso="elegir_horario" />

      {/* Con quién son estos horarios. Es lo que decide si el nombre
          del profesional hace falta al lado de cada horario, así que
          conviene que el paciente lo lea antes.

          Si no sabemos con quién son, NO se pone nada: "Horarios
          disponibles." a secas no dice nada que el título no haya dicho
          ya, y una línea que no informa es ruido que empuja el
          calendario más abajo. */}
      {profesionalDeLaAgenda && !sinHorarios && (
        // Resaltado y no en gris: no es una nota al pie, es el filtro
        // con el que está mirando la agenda. Si no lo registra, elige un
        // horario creyendo que había más opciones de las que hay.
        <Aviso tono="neutro" titulo={`Horarios disponibles con ${profesionalDeLaAgenda}.`} />
      )}

      {/* ── Con qué cobertura está reservando (27/10/2026) ─────────────────
          Va ACÁ, arriba de la grilla, y no al final: cuando elige el horario
          ya tiene que saber que ese turno se paga. Enterarse en el mostrador
          es el peor lugar posible. Se repite en el repaso previo a confirmar,
          donde dice "Obra social: Particular". */}
      {todosParticulares && !sinHorarios && (
        <Aviso
          tono="atencion"
          titulo="Turnos particulares"
          detalle={
            filtros.profesionalId
              ? "Este profesional no atiende tu obra social — todos los horarios disponibles se reservan de forma particular."
              : "Tu obra social no cubre ninguno de estos horarios — se reservan de forma particular."
          }
        />
      )}
    </>
  )

  /** Lo mismo que el filtro de arriba, pero sin el profesional. */
  const sinElProfesional = { ...elegido }
  delete sinElProfesional.profesionalId

  return marco(
    <>
      {conEjemplos && (
        <Aviso
          titulo="Horarios de ejemplo"
          detalle="La agenda real no devolvió turnos con estos filtros, así que estos son inventados para poder seguir probando."
          tono="atencion"
        />
      )}

      {sinHorarios ? (
        <>
          {encabezadoDeLosHorarios}
          <AnotarHito token={token} hito="sin_horarios" formato={formato} />

          {/* El "por qué" del proxy manda sobre cualquier texto nuestro: sabe
              cosas que nosotros no —"hay agenda pero sólo se reserva por
              teléfono" es un cero que no se arregla cambiando filtros—. Es la
              misma función que ya usaba la rama de reprogramar. */}
          <Aviso
            tono="atencion"
            titulo={
              filtros.profesionalId
                ? "No encontramos horarios con ese profesional"
                : "No hay horarios disponibles"
            }
            detalle={
              mensajeSinTurnos(agendaNueva.infoSinTurnos) ||
              (!filtros.profesionalId
                ? "No encontramos turnos en los próximos días. Escribinos por WhatsApp y buscamos una alternativa."
                : reemplazaElTurnoPrevio(contexto.intencion)
                  ? // Reagendando: no se le sugiere cambiar de profesional.
                    "Puede que tenga la agenda completa. Escribinos por WhatsApp y buscamos un horario con el mismo profesional."
                  : "Puede que tenga la agenda completa. Probá con todos los horarios o escribinos por WhatsApp.")
            }
          />

          {/* ── Sólo cuando vino a sacar un turno, no a mover uno ─────────
              El consejo como botón y no como frase: "probá sin elegir
              profesional" obligaba al paciente a descubrir solo cómo se hace
              eso, y la única forma era el "Volver" de arriba.

              Pero NO se ofrece si está reagendando (26/10/2026). El que viene
              de "Cambiarlo de horario" quiere el mismo turno en otro momento,
              con SU médico: ofrecerle la agenda de cualquier otro profesional
              es ofrecerle otra cosa, y encima la más fácil de aceptar sin
              darse cuenta. Si ese profesional no tiene horarios, la salida es
              la clínica, no otro médico.

              `reemplazaElTurnoPrevio` es la misma función que decide si hay que
              cancelar el turno viejo al reservar: una sola respuesta a "¿esto
              reemplaza un turno?", que es justamente lo que ya se había
              unificado el 25/9. */}
          {filtros.profesionalId &&
            !reemplazaElTurnoPrevio(contexto.intencion) &&
            ofreceVerTodos(permisos) && (
            <VerTodos
              token={token}
              ruta={ruta}
              etiqueta="Ver todos los horarios"
              detalle="Con cualquier profesional"
              conservar={sinElProfesional}
            />
          )}
        </>
      ) : (
        <SelectorDeTurnos
          token={token}
          formato={formato}
          dias={diasNuevos}
          paciente={datosParaElResumen}
          // Cómo se llama "Particular" en esta clínica. El selector lo usa en
          // el repaso cuando el horario elegido es de los que no cubre la obra
          // social: el paciente tiene que leerlo antes de confirmar.
          nombreParticular={particularDelTurno?.nombre}
          corregirDatosEn={corregirDatosEn}
          textoDeCorregir={textoDeCorregir}
          etiquetaConfirmar="Confirmar mi turno"
          direccionesPorSede={direccionesNuevo}
          // El MISMO valor que decide el aviso azul de arriba. Si el aviso dice
          // "Horarios disponibles con X", los chips no repiten el nombre; si no
          // lo dice, cada horario lo lleva. Dos reglas separadas para la misma
          // pregunta es cómo un día aparecía el nombre y al siguiente no.
          profesionalFijo={profesionalDeLaAgenda}
          ocultarProfesional={config?.ocultarNombreDeProfesionales === true}
          // El "Volver" va adentro por el mismo motivo que el título: en el
          // repaso el paso atrás es "Elegir otro horario", y dos formas de
          // volver que hacen cosas distintas en la misma pantalla es cómo se
          // pierde el turno que ya se eligió.
          encabezado={encabezadoDeLosHorarios}
        />
      )}
    </>,
    "amplio",
  )
}

/**
 * La dirección de cada sede, por id (28/9/2026).
 *
 * El paciente confirma un turno mirando "Sede: OFTALMO Medicina Ocular". Con
 * una sola sede alcanza; con varias de la misma institución, sede y dirección
 * son una unidad y el nombre solo no le dice a dónde tiene que ir.
 *
 * Sale de la misma llamada que arma la lista de sedes, que ya devuelve el
 * domicilio. Se resuelve por el `sedeId` del turno ELEGIDO y no por el filtro:
 * quien buscó sin filtrar por sede puede terminar eligiendo un horario de
 * cualquiera de ellas.
 *
 * Si la llamada falla se devuelve un mapa vacío y la fila no se muestra. Una
 * dirección equivocada es peor que ninguna: manda a alguien a otro lado.
 */
async function direccionesDeLasSedes(clienteId: string): Promise<Record<string, string>> {
  const sedes = (await obtenerTodasLasSedes(clienteId).catch(() => null))?.sedes || []
  const mapa: Record<string, string> = {}
  for (const sede of sedes) {
    const id = String((sede as any)?.Id ?? "")
    const domicilio = String((sede as any)?.Domicilio ?? "").trim()
    if (id && domicilio) mapa[id] = domicilio
  }
  return mapa
}

/**
 * El "por qué no hay turnos" que manda el proxy, si lo mandó (23/9/2026).
 *
 * `info_sin_turnos` es la parte de la respuesta que explica un cero. En el caso
 * que motivó esto decía: "Hay profesionales con agenda disponible pero solo se
 * pueden reservar por teléfono". Eso es mucho mejor que cualquier texto nuestro,
 * porque es la razón real y no una suposición.
 *
 * Devuelve `null` cuando no vino nada, y ahí el llamador pone su texto genérico.
 * Lo que no se hace es inventar una causa: un "no hay turnos disponibles" a
 * secas, cuando en realidad sí los hay pero por teléfono, es información falsa.
 */
function mensajeSinTurnos(info: any): string | null {
  if (!info || typeof info !== "object") return null

  const mensaje = typeof info.mensaje === "string" ? info.mensaje.trim() : ""
  if (!mensaje) return null

  const soloTelefono = Array.isArray(info.profesionales_disponibles_solo_telefono)
    ? info.profesionales_disponibles_solo_telefono
    : []

  const nombres = soloTelefono
    .map((p: any) => (typeof p?.nombre === "string" ? p.nombre.trim() : ""))
    .filter(Boolean)

  if (nombres.length > 0) {
    return `${mensaje} (${nombres.join(", ")}). Escribinos por WhatsApp y te ayudamos.`
  }

  return `${mensaje} Escribinos por WhatsApp y te ayudamos.`
}

function VerTodos({
  token,
  etiqueta,
  detalle,
  conservar,
  ruta,
}: {
  token: string
  etiqueta: string
  /** La línea de abajo, igual que en las opciones de la lista. */
  detalle?: string
  /** Obligatorio por lo mismo que en `ElegirFiltro`: este enlace también se
      lleva al paciente al paso siguiente, y lo que no se pasa se pierde. */
  conservar: Record<string, string>
  /** "p" o "c". Ver `rutaDelFormato`: sin esto el chat volvía a las pantallas. */
  ruta: string
}) {
  const params = new URLSearchParams({ ...conservar, sinFiltro: "1" })
  return (
    <EnlaceDePaso
      href={`/${ruta}/${token}?${params.toString()}`}
      className="mt-3 flex min-h-[56px] items-center justify-center rounded-xl border bg-card px-4 py-3 text-center text-card-foreground no-underline hover:bg-accent"
    >
      <span className="block">
        <span className="block font-medium">{etiqueta}</span>
        {detalle && <span className="mt-0.5 block text-sm text-muted-foreground">{detalle}</span>}
      </span>
    </EnlaceDePaso>
  )
}

/**
 * Las listas vienen con nombres de campo distintos según el endpoint y la
 * clínica. Se aceptan las variantes conocidas y se descarta lo que no tenga id
 * y nombre, en vez de mostrar opciones vacías que no llevan a ningún lado.
 */
/**
 * El primer valor no vacío de una lista de nombres de campo posibles.
 *
 * La API devuelve el mismo dato con distinto nombre según el endpoint y la
 * clínica: `Id`, `id`, `Codigo`, `Subespecialidad_Id`… Probar varios es más
 * barato que normalizar el proxy de cada cliente.
 */
function primerCampo(item: any, campos: string[]): string {
  for (const campo of campos) {
    const valor = item?.[campo]
    if (valor !== undefined && valor !== null && String(valor).trim() !== "") {
      return String(valor).trim()
    }
  }
  return ""
}

const CAMPOS_ID = [
  "id",
  "Id",
  "ID",
  "codigo",
  "Codigo",
  "Subespecialidad_Id",
  "Especialidad_Id",
  "Profesional_Id",
  "Sede_Id",
]

const CAMPOS_NOMBRE = [
  "nombre",
  "Nombre",
  "descripcion",
  "Descripcion",
  "Nombre_Completo",
  "nombre_completo",
  "Detalle",
  "detalle",
  "Subespecialidad",
  "Especialidad",
]

/**
 * Normaliza las listas del proxy (especialidades, profesionales) al par que
 * necesita el selector.
 *
 * ── Lo que se descarta, se dice (24/9/2026) ────────────────────────────────
 *
 * Reportado: la lista de subespecialidades del portal traía menos ítems que la
 * misma request en Postman.
 *
 * La versión anterior probaba tres nombres de campo y filtraba en silencio lo
 * que no encajaba. Un ítem cuyo nombre viniera como `Descripcion` o cuyo id
 * fuera `Subespecialidad_Id` desaparecía sin dejar rastro: el paciente veía
 * una lista más corta y nadie se enteraba, porque una lista corta parece una
 * lista.
 *
 * Es el mismo error de siempre con otra ropa — tratar "no supe leerlo" como
 * "no existe". Ahora se prueban más nombres Y se loguea lo que igual queda
 * afuera, con las claves del ítem, así la próxima vez el log dice qué campo
 * falta en vez de que haya que adivinarlo.
 */
function normalizarOpciones(respuesta: any, queEs = "opciones"): Array<{ id: string; nombre: string }> {
  const datos = respuesta?.datos ?? respuesta
  const lista = Array.isArray(datos)
    ? datos
    : datos?.especialidades || datos?.subespecialidades || datos?.profesionales || []
  if (!Array.isArray(lista)) return []

  const opciones: Array<{ id: string; nombre: string }> = []
  const descartados: string[] = []

  for (const item of lista) {
    const id = primerCampo(item, CAMPOS_ID)
    const nombre = primerCampo(item, CAMPOS_NOMBRE)

    if (id && nombre) {
      opciones.push({ id, nombre })
    } else {
      descartados.push(
        `{${Object.keys(item || {}).join(", ")}}${id ? "" : " ← sin id"}${nombre ? "" : " ← sin nombre"}`,
      )
    }
  }

  if (descartados.length > 0) {
    console.warn(
      `[PORTAL] ⚠️ ${descartados.length} de ${lista.length} ${queEs} quedaron afuera por no encontrarles id o nombre. ` +
        `Claves de los descartados: ${descartados.slice(0, 5).join(" | ")}`,
    )
  }

  return opciones
}
