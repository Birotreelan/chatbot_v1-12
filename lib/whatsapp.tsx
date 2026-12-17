import { getWhatsAppConfigByPhoneId, getWhatsAppConfigById, updateWhatsAppStats, getThreadForUser, resetThreadForUser, clearThreadAssistantId, clearAllConversationStates } from "@/lib/db"
import { sendWhatsAppMessage, sendWhatsAppInteractive, sendWhatsAppList } from "@/lib/whatsapp-api"
import { downloadWhatsAppMedia, transcribeAudio } from "@/lib/audio-transcription"
import { saveConversationAudio } from "@/lib/conversation-audio"
import { fraseDerivacion, esContactoMultilinea, contactoDerivacionEnLinea, telefonoParaMensajes } from "@/lib/utils/escalation-contact"
import { getArgentinaDateTime, formatDateWithDayOfWeek } from "@/lib/utils/date-utils"
import { normalizePhoneNumber } from "@/lib/utils"
import { getRedisClient } from "./redis"
import { enqueueUserMessage } from "./user-queue"
import {
  saveConversationMessage,
  isConversationPaused,
  getConversationMessages,
  type ConversationMessage,
} from "./conversations"
import { laIaRedacta } from "./redaccion/switch"
import { aFormatoDeWhatsApp, restosDeMarkdown } from "./redaccion/formato-whatsapp"
import { empiezaConSaludo, personalizarSaludo } from "./conversation-state/saludo-propio"
import { registrarMensajeEntrante, normalizarMomento } from "./ventana-atencion"
import { estaBloqueado } from "./contactos-bloqueados"
import { estadoDeLaCancelacion } from "./cancelacion-de-turno"
import { PAYLOAD_BOTON_REAPERTURA, registrarRespuesta } from "./reapertura"
import { atenderRespuestaDeEncuesta } from "./encuestas/atender-encuesta"
import { atencionPorChatWeb } from "./atencion/switch"
import {
  leerRecordatorioDelMensaje,
  wamidDelMensajeRespondido,
  pacientesDelTelefono,
  quienEstaEscribiendo,
} from "./recordatorio-del-mensaje"
import { pedirDniParaDesambiguar } from "./conversation-state/patient-detection/patient-flow-handler"
import { buildMultiplePatientGreeting } from "./conversation-state/patient-detection/patient-templates"
import { agregarMensaje } from "./atencion/conversacion"
import { construirMensajeConEnlace, enviarMensajeConEnlace } from "./portal/mensaje-enlace"
import {
  leerMediaDelWebhook,
  describirArchivoRecibido,
  mensajeDerivacionPorArchivo,
  mensajeSinAtencionHumana,
} from "./media-entrante"
import { usaPortal, derivarAlPortal, datosDesdeElContexto } from "./portal/derivar-al-portal"
import {
  usaSilencio,
  registrarSilencio,
} from "./conversation-state/silencio"
import { cancelacionReciente, mensajeYaCancelado } from "./portal/cancelacion-reciente"
import { PLANTILLA_SIN_TURNO } from "./portal/mensaje-enlace"
import { accionDelBoton } from "./flows/recordatorio-con-botones"
import { presentarSiCorresponde } from "./conversation-state/presentacion-inicial"
import {
  mencionaOtraConsulta,
  personalizarMenu,
  personalizarBotones,
  esBotonOtraConsulta,
  BOTON_OTRA_CONSULTA,
  ETIQUETA_SIN_CONSULTAS,
  BOTON_SIN_CONSULTAS,
} from "./conversation-state/etiquetas-menu"
import { nanoid } from "nanoid"
import { TIMEOUTS, fetchWithRetry } from "./config/timeouts"
import { trackAppointmentEvent, getTemplateSentTime, checkAndTrackUserInitiated, markPendingReschedule, getTemplateTrackingData, isWithinTemplateWindow } from "./appointment-stats"
import { preguntaPorElMotivo, traeOtraConsulta } from "./conversation-state/pregunta-por-el-motivo"
import { estaBloqueadaLaObraSocial } from "./portal/identidad"
import { cancelPendingReminders } from "@/lib/reminders/reminder-queue"
import {
  getActiveSessionByPhone,
  addPendingMessageToSession,
  saveSupportMessage,
  getPendingHumanSupportOffer,
  clearPendingHumanSupportOffer,
  createSupportSession,
  setPendingHumanSupportOffer,
  registrarArchivoEntrante,
} from "./human-support"
import {
  evaluarAtencionHumanaDeLaClinica,
  formatSupportHoursLines,
  formatSupportHoursForPatient,
} from "./human-support-schedule"
import {
  periodoLegible,
  type ExcepcionDeAtencion,
} from "./human-support-excepciones"
import type { DaySchedule, HumanSupportMessage, MediaAdjunta } from "./types"
import { formatScheduleForSystemBlock } from "./utils/schedule-formatter"
import {
  getAppointmentContext,
  saveAppointmentContext,
  getFlowState,
  setFlowState,
  clearFlowState,
  clearAppointmentContext,
  clearAppointmentTurnos,
  snapshotDelTurnoCancelado,
  isConfirmCancelResponse,
  isKeepAppointmentResponse,
  isAttendanceAffirmation,
  isRescheduleChoice,
  resolveCancelAndRescheduleChoice,
  markAppointmentConfirmed,
  isAppointmentConfirmed,
  getAppointmentRef,
  saveClinicaCancellationOffer,
  getClinicaFollowupData,
  clearClinicaCancellationOffer,
  saveStepButtons,
  getStepButtons,
  saveStepPrompt,
  getStepPrompt,
  clearStepState,
  type ChatbotData,
  type ChatbotDataTurno,
  type ChatbotDataTurnoCancelado,
} from "./appointment-flow-state"
import {
  buildConfirmationMessage,
  buildConfirmationMessageNoName,
  buildCancelDoubleConfirmMessage,
  buildCancellationSuccessMessage,
  buildTurnoSelectionMessage,
  buildCancelAllDoubleConfirmMessage,
  buildCancelAllSuccessMessage,
  buildKeepAppointmentMessage,
  buildNoRescheduleMessage,
  buildNoRescheduleMessageFallback,
  buildRescheduleStartMessage,
  buildAlreadyCancelledMessage,
} from "./direct-response-templates"
import { createConversationLogger } from "./conversation-state/logger"
import { getEffectiveFeatureFlags } from "./conversation-state/feature-flags"
import { resolveActiveFlow } from "./conversation-state/active-flow"
import { resolveState } from "./conversation-state/router"
import { composeReentryMessage } from "./conversation-state/router/compose-reentry"
import { handleFarewellIfDetected, detectFarewellPreFlow, detectReciprocalFarewellPreFlow } from "./conversation-state/farewell-handler"
import { detectWrongNumberPreFlow, setWrongPersonState } from "./conversation-state/wrong-number-handler"
import { detectDirectConfirmationPreFlow, buildCancelConfirmationPrompt, buildAskExplicitConfirmationMessage, buildTimeClarificationResponse } from "./conversation-state/direct-confirmation-handler"
import { detectInformationalQueryPreFlow } from "./conversation-state/informational-query-handler"
import { detectPostActionContextPreFlow, savePostActionContext } from "./conversation-state/post-action-context"
import { detectNLUFallbackPreFlow } from "./conversation-state/nlu-fallback-handler"
import { appendToHistory } from "./conversation-state/conversation-history"
import { evaluarSeleccionFueraDeMenu, listarOpciones } from "./conversation-state/opciones-ofrecidas"
import {
  handleTurnSelectionIfPending,
  buildInvalidSelectionMessage,
  buildTurnSelectedMessage,
} from "./conversation-state/turn-selection-handler"
import {
  handleDNIIfAwaiting,
} from "./conversation-state/dni-handler"
import {
  handleBookingSelectionIfPending,
  getBookingFlowState,
  setBookingFlowState,
  buildBookingContextBlock,
  clearBookingFlowState,
} from "./conversation-state/booking-flow-handler"
import {
  mapApiTurnosToOptions,
  buildNewDateSearchTurnoListMessage,
} from "./conversation-state/booking-turno-filter"
import { obtenerTurnos, buscarPaciente } from "./api-tools/api-functions"
import {
  fetchSedes,
  buildSedesMessage,
} from "./conversation-state/shared/sede-handler"
import { saveInitialTurnoPreference } from "./conversation-state/shared/initial-preference"
import { recordDiag, recordDiagSample, DIAG } from "./diagnostics"
import {
  startRescheduleFlow,
  processRescheduleMessage,
  isRescheduleFlowActive,
} from "./conversation-state/reschedule-flow-integration"
import { getEffectiveFeatureFlags as getFeatureFlagsForReschedule } from "./conversation-state/feature-flags"
import {
  initializePatientDetection,
  handlePatientDetectionMessage,
  handleDNIForMultiplePatients,
  shouldUsePatientDetection,
  completePatientDetectionFlow,
  isPatientDetectionFlowActive,
  updatePatientDetectionPhase,
  getIdentifiedPatient,
  clearPatientDetectionFlow,
  returnPatientToMenu,
  resetDetectionToMainMenu,
  restoreDetectionStateFromCache,
} from "./conversation-state/patient-detection/patient-flow-integration"
// getPatientDetectionState vive en el handler, no en la integración (7/9/2026:
// lo importé del módulo equivocado y Next.js sólo avisó con un warning — en
// runtime habría sido `undefined` y hubiera roto el guard del router).
import { getPatientDetectionState } from "./conversation-state/patient-detection/patient-flow-handler"
import { isWhatsAppWidgetPresetMessage } from "./whatsapp-widget-preset-message"
import {
  initializeExistingPatientFlow,
  handleExistingPatientMessage,
  isExistingPatientFlowActive,
  clearExistingPatientFlow,
  getExistingPatientFlowPhase,
  resumeExistingPatientBroadSearch,
} from "./conversation-state/existing-patient/existing-patient-flow-integration"
import {
  initializeNewPatientFlow,
  handleNewPatientMessage,
  isNewPatientFlowActive,
  clearNewPatientFlow,
} from "./conversation-state/new-patient/new-patient-flow-integration"
import {
  handleContextualIntent,
  type ContextualIntentResult,
} from "./conversation-state/pending-flow-nlu/contextual-intent-handler"
import { buildDispatcherContext } from "./conversation-state/ai-dispatcher/context-builder"
import { runAIDispatcher } from "./conversation-state/ai-dispatcher/dispatcher"
import { executeDispatcherDecision, conSaludoSiCorresponde, type ExecutorDeps } from "./conversation-state/ai-dispatcher/tool-executor"


// Función para extraer el contenido del mensaje según su tipo
function extractMessageContent(message: any): {
  content: string
  audioId?: string
  audioMimeType?: string
  media?: MediaAdjunta
} {
  switch (message.type) {
    case "text":
      return { content: message.text?.body || "" }
    case "button":
      return { content: message.button?.text || message.button?.payload || "" }
    case "interactive":
      if (message.interactive?.type === "button_reply") {
        return { content: message.interactive.button_reply?.id || message.interactive.button_reply?.title || "" }
      } else if (message.interactive?.type === "list_reply") {
        return { content: message.interactive.list_reply?.id || message.interactive.list_reply?.title || "" }
      }
      return { content: "" }
    case "audio":
      // For audio messages, return the audio ID for later transcription
      return {
        content: "",
        audioId: message.audio?.id,
        audioMimeType: message.audio?.mime_type || "audio/ogg",
      }

    // ── Archivos que manda el paciente (21/9/2026) ──────────────────────────
    //
    // Estos tres tipos caían antes en `default: { content: "" }`. El media_id se
    // perdía —y vive solo 7 días, sin forma de recuperarlo después— y el mensaje
    // seguía viaje vacío: burbuja en blanco para el agente, o el embudo entero
    // procesando un string vacío. Ver lib/media-entrante.ts.
    case "image":
    case "document":
    case "video": {
      const leida = leerMediaDelWebhook(message)
      if (!leida) return { content: "" }
      return {
        content: describirArchivoRecibido(leida.media, leida.caption),
        media: leida.media,
      }
    }

    default:
      return { content: "" }
  }
}

// Función para verificar si un mensaje ya ha sido procesado
async function isMessageProcessed(messageId: string): Promise<boolean> {
  try {
    const redisClient = getRedisClient()
    if (!redisClient) {
      console.warn("[WHATSAPP] Redis no disponible, no se puede verificar duplicados")
      return false
    }

    const key = `processed_message:${messageId}`
    const exists = await redisClient.get(key)
    return exists !== null
  } catch (error) {
    console.error("[WHATSAPP] Error verificando mensaje procesado:", error)
    return false
  }
}

// Función para marcar un mensaje como procesado
async function markMessageAsProcessed(messageId: string): Promise<void> {
  try {
    const redisClient = getRedisClient()
    if (!redisClient) {
      console.warn("[WHATSAPP] Redis no disponible, no se puede marcar mensaje como procesado")
      return
    }

    const key = `processed_message:${messageId}`
    // Guardar por 24 horas (86400 segundos)
    await redisClient.set(key, "1", { ex: 86400 })

  } catch (error) {
    console.error("[WHATSAPP] Error marcando mensaje como procesado:", error)
  }
}

// ============================================================================
// RESPUESTAS DIRECTAS (SIN OPENAI) PARA FLUJOS DE CONFIRMACION/CANCELACION
// ============================================================================

interface DirectResponseContext {
  phoneNumberId: string
  accessToken: string
  userPhoneNumber: string
  configId: string
  clienteId?: string
}

/**
 * Envia una respuesta directa al usuario y guarda en el historial
 */
// Botones para los prompts de decisión de cancelación / reagendamiento.
const CANCEL_CONFIRM_BUTTONS = [
  { id: "1", title: "Sí, cancelar" },
  { id: "2", title: "No, mantener" },
]
/**
 * Botones cuando la cancelación es el paso previo a un reagendamiento
 * (postCancelAction). "Sí, cancelar" a secas asustaba al paciente que sólo
 * quería cambiar la fecha — caso Ives, 31/8/2026.
 */
const CANCEL_TO_REBOOK_BUTTONS = [
  { id: "1", title: "Sí, ver fechas" },
  { id: "2", title: "No, mantener" },
]
const RESCHEDULE_OFFER_BUTTONS = [
  { id: "1", title: "Reagendar" },
  { id: "2", title: "No reagendar" },
]

/**
 * La oferta de reagendar, con un solo botón (29/9/2026).
 *
 * "No reagendar" era una opción que no hacía nada y costaba dos mensajes: el
 * toque del paciente y el "bueno, listo" nuestro. Quien no quiere reagendar no
 * toca nada y la conversación termina, que es lo que pasa igual en la práctica.
 *
 * Se conserva `RESCHEDULE_OFFER_BUTTONS` con las dos porque los clientes sin
 * portal siguen usando el menú numerado, donde la opción 2 sí tiene sentido:
 * ahí el flujo de reserva es conversacional y el paciente necesita una forma
 * explícita de salir.
 */
const RESCHEDULE_OFFER_BOTON_UNICO = [{ id: "1", title: "Reagendar turno" }]

/**
 * El turno del mensaje que el paciente tocó (13/11/2026).
 *
 * Primero el recordatorio atado a ESE mensaje; si no está, el contexto del
 * teléfono, que es el comportamiento anterior.
 *
 * Por qué importa el orden: el contexto del teléfono es uno solo y lo
 * sobrescribe el próximo recordatorio, o una búsqueda del paciente por
 * teléfono en `pacientes` —que con un teléfono de familia devuelve a otra
 * persona, y con un paciente que nunca se atendió devuelve al familiar que sí
 * está—. Confirmando desde ahí, la madre que saca turno para sus dos hijos
 * confirma siempre el último, o el de quien no es.
 *
 * Cuando acierta por `wamid`, el contexto del teléfono se actualiza con ese
 * mismo turno: lo que sigue del flujo —el menú, el marcado de confirmado, el
 * doble paso de cancelación— lo lee de ahí, y tienen que estar hablando del
 * mismo turno que se acaba de confirmar.
 *
 * Ver lib/recordatorio-del-mensaje.ts.
 */
async function turnoDelMensajeTocado(
  message: any,
  userPhoneNumber: string,
  config: any,
): Promise<ChatbotData | null> {
  const wamid = wamidDelMensajeRespondido(message)

  const delMensaje = await leerRecordatorioDelMensaje({
    configId: config.id,
    telefono: userPhoneNumber,
    wamid,
  })

  if (delMensaje) {
    console.log(
      `[RECORDATORIO] Botón de ${wamid}: se opera sobre su propio turno ` +
        `(dni ${delMensaje.paciente?.dni || "—"}, ${delMensaje.turnos?.[0]?.fecha || "sin fecha"} ` +
        `${delMensaje.turnos?.[0]?.hora || ""})`,
    )
    await saveAppointmentContext(userPhoneNumber, config.id, delMensaje).catch(() => {})
    return delMensaje
  }

  const delTelefono = await getAppointmentContext(userPhoneNumber, config.id)
  console.log(
    `[RECORDATORIO] Botón sin recordatorio propio (wamid: ${wamid || "no vino"}): ` +
      `se usa el contexto del teléfono` +
      `${delTelefono ? ` (dni ${delTelefono.paciente?.dni || "—"})` : " — que está vacío"}`,
  )
  return delTelefono
}

async function sendDirectResponse(
  ctx: DirectResponseContext,
  message: string,
  phase = "direct",
  buttons?: Array<{ id: string; title: string }>,
): Promise<boolean> {
  const logger = createConversationLogger(ctx.userPhoneNumber, ctx.configId, phase)
  try {
    /**
     * ── Lo que se quitó de acá (12/11/2026) ───────────────────────────────
     *
     * En este punto vivían dos reglas de silencio que ya no están:
     *
     *  · "una vez por ventana": un mensaje con una etiqueta —derivación,
     *    cancelación no permitida— no se repetía por 24 h. La rama la marcaba
     *    con `opciones.unaVezPorVentana`, y el bloque de datos de contacto se
     *    etiquetaba solo, mirando si el texto traía teléfonos.
     *  · "idéntica a la anterior": no salía un texto igual al último enviado.
     *
     * Las dos ahorraban mensajes y las dos tenían el mismo costo: el paciente
     * que vuelve a preguntar algo que ya le contestamos recibía silencio, y
     * desde afuera el silencio no se distingue de un número que no funciona.
     * Se decidió pagar el mensaje repetido.
     *
     * Lo que SÍ queda es callar ante un cierre conversacional —"gracias",
     * "chau"—, que no es una repetición: es un mensaje que no hace falta ni la
     * primera vez. Ver lib/conversation-state/silencio.ts.
     *
     * Si alguna vez se quieren de vuelta, están en el historial de git:
     * buscar `esIdenticoALoUltimo` antes de esta fecha.
     */
    /**
     * ── La IA reescribe el mensaje, si el cliente lo tiene prendido
     *    (25/11/2026) ─────────────────────────────────────────────────────
     *
     * Etapa 3 del plan: "la IA pasa a escribir lo que el paciente lee". Acá, en
     * el embudo, por el mismo motivo que la presentación y la etiqueta del
     * menú: las 161 funciones que arman mensajes no se pueden tocar de a una
     * sin dejar el sistema con dos formas de escribir.
     *
     * ── Por qué ANTES de la presentación ───────────────────────────────────
     *
     * Para que "Soy Iris, tu asistente virtual de inteligencia artificial" se
     * antepone después y quede fuera del alcance del modelo. Es la frase que no
     * puede cambiar de forma: la guarda que evita presentarse dos veces la
     * busca literal, y una redacción que la diga "con otras palabras" hace que
     * el bot se presente dos veces o ninguna.
     *
     * Y antes de la etiqueta del menú por lo mismo: el redactor no toca las
     * líneas numeradas, así que `personalizarMenu` sigue encontrándolas igual.
     *
     * Apagado para todos hasta que se prenda de a uno. Ver lib/redaccion/.
     */
    try {
      const configRedaccion = await getWhatsAppConfigById(ctx.configId)
      if (laIaRedacta(configRedaccion)) {
        const { redactar } = await import("./redaccion/redactor")
        const historial = await getConversationMessages(ctx.configId, ctx.userPhoneNumber, 4, 0).catch(
          () => ({ messages: [] as ConversationMessage[] }),
        )
        const redaccion = await redactar({
          mensaje: message,
          fase: phase,
          historial: historial.messages?.map((m) => ({ role: m.role, content: m.content })),
        })
        message = redaccion.texto
      }
    } catch (error) {
      // La redacción es una mejora, no un requisito: si algo falla acá, sale el
      // mensaje de siempre. Ni un paciente se queda sin respuesta por esto.
      console.error("[REDACCION] No se pudo evaluar la reescritura:", error)
    }

    // Presentación como asistente de IA en la primera respuesta del día
    // (17/9/2026). Se decide acá, en el embudo, y no en cada rama: estaba
    // resuelta a mano en 13 lugares y cada capa nueva se olvidaba —el executor,
    // el router primario y el NLU fallback, tres parches del mismo agujero.
    // Ver lib/conversation-state/presentacion-inicial.ts.
    message = await presentarSiCorresponde(message, ctx.configId, ctx.userPhoneNumber)

    /**
     * ── El saludo que escribió la clínica (25/11/2026) ────────────────────
     *
     * Reemplaza el saludo generado —"*¡Bienvenido a Salud Ocular!*" y sus tres
     * variantes— por el texto propio del cliente. Mismo criterio que la
     * etiqueta del menú: está escrito literal en siete lugares de
     * patient-templates más los dos que arma la presentación, y el embudo es el
     * único punto donde ninguno se olvida.
     *
     * Va DESPUÉS de la presentación porque la presentación es la que arma dos
     * de las cuatro formas; antes, esas dos no existirían todavía. Y no toca la
     * línea "Soy Iris, tu asistente virtual de inteligencia artificial": ver la
     * nota del módulo.
     */
    if (empiezaConSaludo(message)) {
      try {
        const configSaludo = await getWhatsAppConfigById(ctx.configId)
        message = personalizarSaludo(message, configSaludo?.saludoPropio, configSaludo?.displayName)
      } catch {
        // Un saludo sin personalizar es infinitamente mejor que una respuesta
        // que no sale.
      }
    }

    // Etiqueta propia de "Realizar otra consulta" (22/9/2026). Mismo criterio
    // que la presentación: se decide en el embudo porque el texto está escrito
    // en unos veinte menús distintos y cualquiera que se agregue mañana queda
    // cubierto sin acordarse. Ver lib/conversation-state/etiquetas-menu.ts.
    //
    // Sólo se lee la configuración si el mensaje realmente trae la etiqueta:
    // en el caso normal no cuesta nada.
    if (mencionaOtraConsulta(message) || buttons?.some((b) => b.title === BOTON_OTRA_CONSULTA)) {
      try {
        const configEtiquetas = await getWhatsAppConfigById(ctx.configId)
        /**
         * La etiqueta propia del cliente manda (24/11/2026).
         *
         * Si alguien escribió "Realizar otra consulta o solicitar turno de
         * estudios", está diciendo que esa opción en su clínica sirve para
         * algo; no somos nosotros los que vamos a contradecirlo. Recién cuando
         * no hay etiqueta propia Y la clínica no tiene nada cargado para
         * contestar, la opción pasa a decir lo que realmente va a hacer:
         * derivar. Ver lib/clinic-info/disponibilidad.ts.
         */
        let etiqueta = configEtiquetas?.etiquetaOtraConsulta
        let boton = configEtiquetas?.botonOtraConsulta
        // El cliente sale de la configuración y no de `ctx`, donde es
        // opcional: sin cliente no se puede saber nada y el menú tiene que
        // quedar como estaba, no cambiar por falta de dato.
        const clienteDelMenu = ctx.clienteId || configEtiquetas?.cliente_id
        if (!etiqueta?.trim() && !boton?.trim() && clienteDelMenu) {
          const { clinicaRespondeConsultas } = await import("./clinic-info/disponibilidad")
          if (!(await clinicaRespondeConsultas(clienteDelMenu))) {
            etiqueta = ETIQUETA_SIN_CONSULTAS
            boton = BOTON_SIN_CONSULTAS
          }
        }
        message = personalizarMenu(message, etiqueta)
        buttons = personalizarBotones(buttons, boton)
      } catch {
        // Una etiqueta sin personalizar es infinitamente mejor que una
        // respuesta que no sale.
      }
    }

    /**
     * ── El formato, lo último antes de enviar (25/11/2026) ────────────────
     *
     * WhatsApp usa UN asterisco para negrita; con dos no interpreta nada y el
     * paciente lee los asteriscos. Pasaba con la primera redacción de la IA
     * —los modelos escriben Markdown— y pasaba desde antes en el repaso de la
     * reserva, que tiene `**DATOS DEL PACIENTE:**` escrito a mano en tres
     * archivos. Ver lib/redaccion/formato-whatsapp.ts.
     *
     * Va acá, al final y para todos, porque es una propiedad del canal y no de
     * quién escribió el texto: cualquier cosa que salga por WhatsApp tiene que
     * estar en el formato de WhatsApp. La conversión es idempotente, así que un
     * mensaje que ya venía bien sale igual.
     */
    message = aFormatoDeWhatsApp(message)
    const restos = restosDeMarkdown(message)
    if (restos) {
      // No bloquea el envío: un mensaje con un asterisco de más es mejor que
      // ningún mensaje. Pero queda dicho, porque el que lo ve es el paciente.
      console.warn(`[FORMATO] ${restos} (fase ${phase}). Revisar lib/redaccion/formato-whatsapp.ts.`)
    }

    if (buttons && buttons.length > 0) {
      try {
        await sendWhatsAppInteractive(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, message, buttons)
      } catch {
        // Fallback a texto plano si el envío interactivo falla
        await sendWhatsAppMessage(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, message)
      }
    } else {
      await sendWhatsAppMessage(
        ctx.phoneNumberId,
        ctx.accessToken,
        ctx.userPhoneNumber,
        message
      )
    }

    await saveConversationMessage({
      id: nanoid(),
      role: "assistant",
      content: message,
      timestamp: new Date().toISOString(),
      phoneNumber: ctx.userPhoneNumber,
      configId: ctx.configId,
    })

    // Guardar en historial conversacional (para entity extractor y response generator)
    appendToHistory(ctx.userPhoneNumber, { role: 'bot', text: message, timestamp: Date.now() }).catch(() => {})

    await updateWhatsAppStats(ctx.configId, { messagesProcessed: 1 })

    // Recordar los botones y el texto del paso actual (para re-mostrarlos en una
    // consulta intercalada o un "no te entendí"). No lo hacemos para la propia
    // respuesta intercalada/fallback (no deben pisar el paso real que reemplazan).
    if (phase !== "router-interjection-resume" && phase !== "router-fallback-resume") {
      await saveStepButtons(ctx.userPhoneNumber, ctx.configId, buttons || [])
      await saveStepPrompt(ctx.userPhoneNumber, ctx.configId, message)
    }

    logger.info("Respuesta directa enviada", { messageLength: message.length })
    return true
  } catch (error) {
    logger.error("Error enviando respuesta directa", error as Error)
    return false
  }
}

/**
 * Envía el resultado de initializeExistingPatientFlow o handleExistingPatientMessage.
 * - Si tiene sedesListRows → WhatsApp List Message
 * - Si tiene searchTypeButtons → WhatsApp Reply Buttons
 * - De lo contrario → texto plano vía sendDirectResponse
 */
async function sendExistingPatientResult(
  ctx: DirectResponseContext,
  result: {
    message?: string
    action?: string
    sedesListRows?: Array<{ id: string; title: string; description?: string }>
    searchTypeButtons?: Array<{ id: string; title: string }>
    turnosButtons?: Array<{ id: string; title: string }>
    confirmationButtons?: boolean
    atrasButton?: boolean
    modifyMenuRows?: Array<{ id: string; title: string; description?: string }>
  },
  phase = "existing_patient_flow"
): Promise<void> {
  if (!result.message) return

  // Obra social no habilitada para turnos online: antes esto solo daba el teléfono
  // de la clínica. Pedido de Nicolás (9/7/2026): ofrecer también atención humana acá
  // cuando la clínica la tenga activa — mismo criterio que el resto de las
  // derivaciones (offerHumanOrSendPhone/shouldOfferHuman). Ver PLAN-DE-TRABAJO.md.
  if (result.action === 'obra_social_no_permite_turnos_online') {
    const config = await getWhatsAppConfigById(ctx.configId)
    if (config && (await shouldOfferHuman(config))) {
      await offerHumanOrSendPhone(ctx, config, result.message, phase)
      return
    }
  }

  // Acciones TERMINALES: el flujo termina acá, no hay un próximo paso pendiente
  // que retomar (ej: reserva ya enviada, cupo alcanzado, obra social no habilitada).
  // Si guardáramos este mensaje como "paso actual", una consulta intercalada
  // posterior lo re-mostraría como si fuera un paso vigente (bug 26/8/2026, tel.
  // 2215029948: "qué hay que llevar" → reenvío incoherente de "tu solicitud fue
  // enviada exitosamente"). Limpiamos en vez de guardar.
  const TERMINAL_ACTIONS = new Set([
    'turno_reservado',
    'nuevo_turno_no_permitido',
    'obra_social_no_permite_turnos_online',
    'limite_turnos_alcanzado',
  ])

  if (result.action && TERMINAL_ACTIONS.has(result.action)) {
    // Cierre del embudo de reserva (Fase 0): 'turno_reservado' es el único
    // desenlace exitoso; los otros tres son bloqueos de negocio.
    void recordDiag(
      ctx.configId,
      result.action === 'turno_reservado' ? DIAG.RESERVA_EXITOSA : `bloqueo:${result.action}`,
    )
    await clearStepState(ctx.userPhoneNumber, ctx.configId)
  } else {
    // Recordar los botones y el texto de reply del paso (para re-mostrarlos ante una
    // consulta intercalada o un "no te entendí" — Refactor Paso 3, 18/8/2026).
    await saveStepButtons(ctx.userPhoneNumber, ctx.configId, result.searchTypeButtons || result.turnosButtons || [])
    await saveStepPrompt(ctx.userPhoneNumber, ctx.configId, result.message)
  }

  const _saveHistory = async (msg: string) => {
    await saveConversationMessage({ id: nanoid(), role: "assistant", content: msg, timestamp: new Date().toISOString(), phoneNumber: ctx.userPhoneNumber, configId: ctx.configId })
    appendToHistory(ctx.userPhoneNumber, { role: 'bot', text: msg, timestamp: Date.now() }).catch(() => {})
    await updateWhatsAppStats(ctx.configId, { messagesProcessed: 1 })
  }

  // Límite de WhatsApp para body de mensajes interactivos
  const WA_INTERACTIVE_BODY_LIMIT = 1024

  const _tryInteractive = async (buttons: Array<{ id: string; title: string }>, label: string): Promise<boolean> => {
    try {
      await sendWhatsAppInteractive(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, result.message!, buttons)
      await _saveHistory(result.message!)
      return true
    } catch (err) {
      console.error(`[WHATSAPP] Error enviando ${label}, fallback a texto:`, err)
      return false
    }
  }

  /**
   * Para mensajes largos (lista de turnos): el body excede el límite de 1024 chars
   * de WhatsApp para mensajes interactivos. Solución: enviar el texto como mensaje
   * normal primero, luego enviar un segundo mensaje interactivo corto con los botones.
   */
  const _tryInteractiveSplit = async (buttons: Array<{ id: string; title: string }>, label: string): Promise<boolean> => {
    const msg = result.message!
    if (msg.length <= WA_INTERACTIVE_BODY_LIMIT) {
      // Mensaje corto: enviar todo junto como siempre
      return _tryInteractive(buttons, label)
    }
    // Mensaje largo: split en dos envíos
    try {
      // 1. Texto de la lista (plain text)
      await sendWhatsAppMessage(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, msg)
      // 2. Botones con body corto
      const buttonBody = "¿Cómo deseás continuar? Podés enviarme el *número* del turno que querés reservar o usar el botón para ver más fechas disponibles."
      await sendWhatsAppInteractive(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, buttonBody, buttons)
      await _saveHistory(msg)
      return true
    } catch (err) {
      console.error(`[WHATSAPP] Error enviando ${label} (split), fallback a texto:`, err)
      return false
    }
  }

  // List Message para selección de sede
  if (result.sedesListRows && result.sedesListRows.length > 0) {
    try {
      await sendWhatsAppList(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, result.message, "Ver sedes", result.sedesListRows, "Sedes disponibles")
      await _saveHistory(result.message)
      return
    } catch (listErr) {
      console.error("[WHATSAPP] Error enviando sede list message, fallback a texto:", listErr)
    }
  }

  // List Message para menú de modificación de datos
  if (result.modifyMenuRows && result.modifyMenuRows.length > 0) {
    try {
      await sendWhatsAppList(ctx.phoneNumberId, ctx.accessToken, ctx.userPhoneNumber, result.message, "Ver opciones", result.modifyMenuRows, "¿Qué dato modificar?")
      await _saveHistory(result.message)
      return
    } catch (listErr) {
      console.error("[WHATSAPP] Error enviando modify menu list message, fallback a texto:", listErr)
    }
  }

  // Reply Buttons para tipo de búsqueda (3 opciones de busqueda — texto ya incluye "0. Volver al paso anterior")
  if (result.searchTypeButtons && result.searchTypeButtons.length > 0) {
    if (await _tryInteractive(result.searchTypeButtons, "search type buttons")) return
  }

  // Reply Buttons para paginación de turnos ("Ver más" y/o "Volver a paso ant.")
  // Usa split porque la lista de turnos suele superar los 1024 chars del límite de WhatsApp
  if (result.turnosButtons && result.turnosButtons.length > 0) {
    if (await _tryInteractiveSplit(result.turnosButtons, "turnos buttons")) return
  }

  // Reply Buttons para confirmación de turno
  if (result.confirmationButtons) {
    const btns = [
      { id: "1", title: "Sí, confirmar" },
      { id: "2", title: "No, modificar" },
      { id: "0", title: "Volver a paso ant." },
    ]
    if (await _tryInteractive(btns, "confirmation buttons")) return
  }

  // Reply Button "Volver a paso anterior" para nombre de profesional (texto libre)
  if (result.atrasButton) {
    if (await _tryInteractive([{ id: "0", title: "Volver a paso ant." }], "atras button")) return
  }

  await sendDirectResponse(ctx, result.message, phase)
}

/**
 * Forma real de la respuesta de `Action: "confirmar_turno"` (verificada contra
 * el proxy el 31/8/2026). Reconfirmar un turno ya confirmado NO es un error:
 * devuelve success:true, cantidad_confirmados:0 y el turno listado en
 * turnos_ya_confirmados. Los campos de cantidad son opcionales porque no todos
 * los proxies de clientes los devuelven.
 */
interface ProxyConfirmBody {
  success?: boolean
  error?: string
  cantidad_confirmados?: number
  cantidad_ya_confirmados?: number
  total_turnos_encontrados?: number
  mensaje?: string
  [key: string]: unknown
}

/**
 * Por qué falló la confirmación. Importa porque el mensaje al paciente es
 * distinto: ante una falla técnica tiene sentido pedirle que reintente; si el
 * turno no existe más, reintentar no va a funcionar nunca y hay que derivarlo.
 */
type MotivoFalloConfirmacion =
  | "turno_no_encontrado"
  | "falla_tecnica"
  | "sin_documento"
  /** No tenemos ningún turno en el contexto: no hay qué confirmar. */
  | "sin_turno"

interface ResultadoConfirmacion {
  exito: boolean
  motivo?: MotivoFalloConfirmacion
}

/**
 * El proxy responde `{ error: "No se encontraron turnos para el paciente en la
 * fecha especificada." }` (verificado el 31/8/2026) cuando el turno ya no está
 * agendado para esa fecha — típicamente porque la clínica lo movió o canceló.
 * Se matchea por subcadena (sin acentos en la frase buscada) para no depender
 * de la redacción exacta del resto del mensaje.
 */
function esTurnoNoEncontrado(body: ProxyConfirmBody | null): boolean {
  const texto = typeof body?.error === "string" ? body.error : ""
  if (!texto) return false
  return texto.toLowerCase().includes("no se encontraron turnos")
}

/**
 * Mensaje al paciente cuando la confirmación no se pudo completar.
 */
function mensajeFalloConfirmacion(motivo: MotivoFalloConfirmacion, escalationPhoneNumber?: string): string {
  if (motivo === "turno_no_encontrado") {
    const contacto = escalationPhoneNumber
      ? fraseDerivacion('Para verificarlo, por favor comunicate con nosotros', escalationPhoneNumber)
      : `Por favor comunicate con la clínica para verificarlo.`
    return `No encontramos un turno agendado a tu nombre para esa fecha. Es posible que haya sido modificado o cancelado.\n\n${contacto}`
  }
  if (motivo === "sin_documento") {
    /**
     * El recordatorio llegó sin DNI (19/11/2026).
     *
     * Caso real: Omar Chocobar, turno 27915 del Consultorio Dr. Arroyo. El
     * sistema de la clínica mandó el recordatorio con `"dni": ""`, y confirmar
     * contra el proxy necesita documento + fecha. El paciente tocó "Confirmar"
     * a las 11:43, a las 11:57 y a las 15:28, y las tres veces recibió
     * "intentá de nuevo en unos minutos".
     *
     * Ese mensaje es el daño: invita a repetir algo que no puede funcionar
     * nunca, y el paciente se queda creyendo que confirmó. Mientras el
     * recordatorio venga sin documento no hay reintento que lo arregle, así
     * que se lo deriva a la clínica, que es lo único que sí lo resuelve.
     *
     * El arreglo de fondo es de la otra punta: que el sistema mande el DNI, o
     * que `confirmar_turno` acepte el `agenda_id` —que nosotros SÍ tenemos,
     * viene en el mismo recordatorio—.
     */
    const contacto = escalationPhoneNumber
      ? fraseDerivacion("Para confirmarlo, por favor comunicate con nosotros", escalationPhoneNumber)
      : "Por favor comunicate con la clínica para confirmarlo."
    return `No pudimos confirmar tu turno desde acá porque nos faltan algunos datos tuyos.\n\n${contacto}`
  }
  if (motivo === "sin_turno") {
    /**
     * No hay turno en el contexto (25/11/2026).
     *
     * El caso que lo destapó —el más frecuente de todos, ver
     * `confirmarTurnoEnProxy`— es el paciente que acaba de pedir un turno por
     * el portal: la pantalla le dijo "pendiente de aprobación de la clínica",
     * el turno todavía no está en la agenda, y él toca "Confirmar".
     *
     * El mensaje lo dice en ese orden a propósito: primero que no hay nada que
     * confirmar, después el motivo más probable. Al que pidió un turno hace un
     * rato le explica exactamente lo que le pasa; al que llega por cualquier
     * otro camino no le miente, porque no afirma que haya pedido uno.
     *
     * Y no invita a reintentar. Esa es la única cosa que este mensaje no puede
     * hacer: el turno no va a aparecer porque el paciente toque el botón otra
     * vez.
     */
    const contacto = escalationPhoneNumber
      ? fraseDerivacion("Si necesitás confirmarlo ahora, comunicate con nosotros", escalationPhoneNumber)
      : "Si necesitás confirmarlo ahora, comunicate con la clínica."
    return (
      `No encontramos un turno tuyo para confirmar.\n\n` +
      `Si lo pediste hace poco, la clínica todavía tiene que aprobarlo y te vamos a avisar por acá cuando esté listo.\n\n` +
      `${contacto}`
    )
  }
  return "Hubo un problema al confirmar tu turno. Por favor intentá de nuevo en unos momentos."
}

/**
 * ¿La confirmación realmente impactó en el sistema de la clínica?
 *
 * success:true por sí solo no alcanza como criterio: decirle "confirmamos tu
 * asistencia" a alguien cuyo turno no se tocó sería peor que decirle que hubo
 * un problema. Se exige que las cantidades muestren impacto real.
 *
 * Cuenta como éxito tanto confirmar ahora (cantidad_confirmados > 0) como que
 * ya estuviera confirmado de antes (cantidad_ya_confirmados > 0) — para el
 * paciente el resultado es el mismo, y es lo que hace idempotente al reintento
 * ante un 500.
 *
 * Si el proxy del cliente no devuelve los campos de cantidad, se cae al criterio
 * anterior (success === true) para no romper esas integraciones.
 */
function confirmacionImpacto(body: ProxyConfirmBody | null): boolean {
  if (body?.success !== true) return false

  const confirmados = body.cantidad_confirmados
  const yaConfirmados = body.cantidad_ya_confirmados
  const tieneCantidades = typeof confirmados === "number" || typeof yaConfirmados === "number"

  if (!tieneCantidades) return true

  return (confirmados ?? 0) > 0 || (yaConfirmados ?? 0) > 0
}

/**
 * Confirma un turno contra el sistema externo (proxy).
 * `exito` es true solo si la confirmación efectivamente impactó (ver
 * confirmacionImpacto). Cuando falla, `motivo` distingue el turno inexistente
 * de una falla técnica, para que el caller le diga al paciente lo que
 * corresponde (ver mensajeFalloConfirmacion).
 * Centraliza el payload de "confirmar_turno" para que todos los caminos de
 * confirmación (turno único y selección múltiple) impacten en el sistema externo.
 */
async function confirmarTurnoEnProxy(
  config: any,
  chatbotData: ChatbotData,
  turnoIndex: number,
  userPhoneNumber: string
): Promise<ResultadoConfirmacion> {
  const turno = chatbotData.turnos?.[turnoIndex]
  /**
   * Con trim (13/11/2026).
   *
   * Los campos de la agenda vienen rellenados con espacios —en el mismo
   * payload se ve `"obra_social_nombre": "OSDE          "`— y el DNI llegó
   * como `" 20755823"`. Un documento con un espacio adelante no coincide con
   * nada del otro lado, y el error que vuelve es indistinguible del de un
   * turno que no existe.
   */
  const dni = String(chatbotData.paciente?.dni || "").trim()
  const fecha = turno?.fecha

  if (!config?.proxy || !fecha || !dni) {
    console.warn("[PROXY] Confirmacion de turno omitida — datos insuficientes", {
      tieneProxy: !!config?.proxy,
      tieneFecha: !!fecha,
      tieneDni: !!dni,
    })
    /**
     * ── Lo que falta decide el mensaje (25/11/2026) ──────────────────────
     *
     * Las tres situaciones se veían iguales —"Hubo un problema, intentá de
     * nuevo"— y sólo una se arregla reintentando.
     *
     * Falta el DOCUMENTO: el recordatorio vino sin DNI (caso Omar Chocobar,
     * 19/11). No hay reintento que lo arregle.
     *
     * Falta el TURNO: no tenemos ninguno en el contexto, así que no hay qué
     * confirmar. Es el agujero más caro del sistema y lo encontró la línea de
     * base: Iglicki Oftalmología, 69 de 162 conversaciones de una semana
     * terminadas acá, el 57% de los errores de las 20 clínicas juntas.
     *
     * El caso real: el paciente pidió turno por el portal, la pantalla le dijo
     * "pendiente de aprobación de la clínica" —así que el turno todavía no está
     * en la agenda— y una hora y media después toca "Confirmar". No hay turno
     * que confirmar, y el bot le pedía reintentar algo que no iba a funcionar
     * nunca. Es la misma forma del caso Patricia con la cancelación, del otro
     * lado del sistema.
     *
     * Falta el PROXY: eso sí es nuestro y es una falla técnica de verdad.
     */
    const motivo: MotivoFalloConfirmacion = !config?.proxy
      ? "falla_tecnica"
      : !fecha
        ? "sin_turno"
        : "sin_documento"
    return { exito: false, motivo }
  }

  try {
    const confirmPayload = {
      Cliente_Id: config.cliente_id,
      Action: "confirmar_turno",
      fecha,
      paciente_datos: { dni },
    }
    console.info("[PROXY] Enviando confirmacion de turno", { url: config.proxy, payload: confirmPayload })
    const response = await fetchWithRetry(
      config.proxy,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmPayload),
      },
      TIMEOUTS.PROXY_TIMEOUT,
      // retryOn5xx (31/8/2026): un 500 acá es seguro de reintentar aunque la
      // primera request sí haya llegado a impactar la confirmación. Verificado
      // contra el proxy real: reconfirmar un turno ya confirmado devuelve
      // success:true con turnos_ya_confirmados[] y "Todos los turnos ya estaban
      // confirmados" — nunca un error. Así que el reintento es idempotente
      // desde el punto de vista del paciente.
      { maxRetries: 2, initialDelayMs: 2000, maxDelayMs: 10000, backoffMultiplier: 2, retryOn5xx: true }
    )

    let proxyBody: ProxyConfirmBody | null = null
    try {
      const bodyText = await response.text()
      proxyBody = bodyText ? JSON.parse(bodyText) : null
    } catch {
      proxyBody = null
    }
    console.info("[PROXY] Respuesta confirmacion de turno", {
      httpStatus: response.status,
      ok: response.ok,
      body: proxyBody,
    })

    const proxySuccess = response.ok && confirmacionImpacto(proxyBody)

    if (!proxySuccess) {
      const motivo: MotivoFalloConfirmacion = esTurnoNoEncontrado(proxyBody) ? "turno_no_encontrado" : "falla_tecnica"
      console.error("[PROXY] El proxy no confirmó el turno", {
        httpStatus: response.status,
        motivo,
        body: proxyBody,
      })
      return { exito: false, motivo }
    }

    if (config.cliente_id) {
      await trackAppointmentEvent({
        clienteId: config.cliente_id,
        phoneNumber: userPhoneNumber,
        eventType: "confirmed",
        timestamp: new Date().toISOString(),
        metadata: { source: "user_initiated_menu", turnoIndex, proxyBody },
      })
    }
    // Marcar el turno como confirmado para no volver a ofrecer "Confirmar asistencia"
    if (config.id) {
      await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(chatbotData))
      // Refrescar el TTL del contexto (48h desde AHORA, no desde que se mandó el
      // recordatorio). Caso Natalia (tel. 1140784331, 7/9/2026): confirmó a las
      // 09:02 con el contexto todavía vivo (por 18 min), y a las 09:31 — 29 min
      // después — quiso cancelar y el contexto ya había expirado (justo se había
      // mandado el recordatorio 47.7h antes). El fallback a buscar el paciente por
      // teléfono en el backend existe para este caso (incidente 2026-07-06), pero
      // acá no encontró al paciente igual, y el bot respondió "no encontré un
      // turno activo". En el momento de confirmar ya validamos el DNI y el turno
      // contra el sistema externo — no hay motivo para dejar que ese conocimiento
      // se pierda si el paciente escribe de nuevo minutos después.
      await saveAppointmentContext(userPhoneNumber, config.id, chatbotData)
    }
    return { exito: true }
  } catch (error) {
    console.error("[PROXY] Error al confirmar turno", error)
    return { exito: false, motivo: "falla_tecnica" }
  }
}

/**
 * Maneja respuestas de doble confirmacion de cancelacion ("1"/"2")
 * Retorna:
 * - false: respuesta no manejada, continuar a OpenAI
 * - true: respuesta manejada completamente
 * - object: respuesta especial (ej: reagendamiento) que necesita procesamiento posterior
 */
/**
 * Paso 5a (Refactor, 18/8/2026): último recurso antes de re-mostrar sin cambios el
 * prompt de un flujo pendiente. Antes, cualquier respuesta que no matcheara el
 * reconocedor local de la rama (dígito exacto, sí/no) volvía a mostrar el mismo
 * mensaje siempre — sin importar si el paciente pedía algo claro ("no quiero
 * cancelar ninguno", "me pasás la dirección"). Caso Felipe, tel. 1161995183,
 * 18/8/2026: ver PLAN-DE-TRABAJO.md. Reusa el mismo mecanismo que ya usan los
 * flujos "reales" (runInterjectionInActiveFlow) para darle al AI Dispatcher una
 * oportunidad de detectar cambio de intención o una consulta intercalada antes
 * de darnos por vencidos. Gateado por intentRouterFull para poder desactivarlo
 * sin tocar el resto del código si hiciera falta.
 */
async function tryPendingFlowInterjectionFallback(
  userPhoneNumber: string,
  userMessage: string,
  config: any,
  value: any,
  flags: any,
): Promise<boolean> {
  if (flags?.intentRouterFull !== true) return false
  return await runInterjectionInActiveFlow(userPhoneNumber, userMessage, config, value, false)
}

async function handlePendingFlowResponse(
  userMessage: string,
  userPhoneNumber: string,
  config: any,
  phoneNumberId: string,
  value: any
): Promise<boolean | { type: 'route_to_reagendamiento'; chatbotData: ChatbotData; turnoIndex: number }> {
  // Verificar feature flags - si directCancellation está OFF, pasar todo a OpenAI
  const flags = await getEffectiveFeatureFlags(config.id)
  const logger = createConversationLogger(userPhoneNumber, config.id, "pending-flow")

  if (!flags.directCancellation) {
    logger.info("directCancellation flag OFF, pasando a OpenAI")
    return false
  }

  // Verificar si hay un flujo pendiente
  const flowState = await getFlowState(userPhoneNumber, config.id)
  if (!flowState) return false

  logger.info("Flujo pendiente detectado", { type: flowState.type })

  const ctx: DirectResponseContext = {
    phoneNumberId,
    accessToken: config.accessToken,
    userPhoneNumber,
    configId: config.id,
    clienteId: config.cliente_id,
  }

  // Obtener contexto del turno (puede ser null si ya fue limpiado post-cancelación)
  const chatbotData = await getAppointmentContext(userPhoneNumber, config.id)

  // Manejar segun el tipo de flujo

  // El paciente tenía varios turnos y le pedimos elegir sobre cuál operar.
  // Acá recibimos el número del turno elegido y derivamos a la acción pendiente.
  if (flowState.type === 'awaiting_turno_selection') {
    if (!chatbotData || !chatbotData.turnos || chatbotData.turnos.length === 0) {
      logger.warn("No hay contexto de turnos para awaiting_turno_selection, pasando a OpenAI")
      await clearFlowState(userPhoneNumber, config.id)
      return false
    }

    const pendingAction = flowState.pendingAction || 'cancel_appointment'
    const esCancelacion = pendingAction === 'cancel_appointment' || pendingAction === 'cancel_and_book_new_appointment'

    // Para cancelación, los turnos se agrupan por fecha (el backend cancela el día completo).
    // Calculamos cuántas opciones hay realmente en el menú mostrado.
    let gruposFechaOrdenados: string[] = []
    if (esCancelacion) {
      const fechasUnicas: string[] = []
      for (const t of chatbotData.turnos) {
        const f = t.fecha || t.Fecha
        if (f && !fechasUnicas.includes(f)) fechasUnicas.push(f)
      }
      gruposFechaOrdenados = fechasUnicas
    }

    const totalOpciones = esCancelacion ? gruposFechaOrdenados.length : chatbotData.turnos.length
    // Para cancelación, existe una opción extra "cancelar todos" al final
    const opcionCancelarTodos = esCancelacion ? totalOpciones + 1 : null
    const maxOpcion = opcionCancelarTodos ?? totalOpciones

    // Extraer el primer número del mensaje (ej: "2", "el 2", "quiero el 2")
    const match = userMessage.match(/\d+/)
    const seleccion = match ? parseInt(match[0], 10) : NaN

    if (isNaN(seleccion) || seleccion < 1 || seleccion > maxOpcion) {
      // Selección inválida: antes de re-mostrar la lista, darle una oportunidad al
      // AI Dispatcher (Paso 5a) — puede ser un cambio de intención o una consulta
      // intercalada, no necesariamente ruido.
      logger.warn("Selección de turno inválida", { userMessage, total: chatbotData.turnos.length })
      if (await tryPendingFlowInterjectionFallback(userPhoneNumber, userMessage, config, value, flags)) {
        return true
      }
      const retryMsg = buildTurnoSelectionMessage(
        chatbotData,
        pendingAction as
          | 'confirm_appointment'
          | 'cancel_appointment'
          | 'cancel_and_book_new_appointment'
      )
      await sendDirectResponse(ctx, retryMsg, "turno_selection")
      return true
    }

    // El paciente eligió "cancelar todos los turnos agendados"
    if (opcionCancelarTodos !== null && seleccion === opcionCancelarTodos) {
      logger.info("Paciente eligió cancelar TODOS los turnos", { total: chatbotData.turnos.length })
      await setFlowState(userPhoneNumber, config.id, {
        type: 'awaiting_cancel_all_confirmation',
        createdAt: new Date().toISOString(),
      })
      const confirmAllMsg = buildCancelAllDoubleConfirmMessage(chatbotData)
      await sendDirectResponse(ctx, confirmAllMsg, "cancel_all_flow")
      return true
    }

    // Mapear la opción elegida al índice real del turno
    // Para cancelación: la opción corresponde a un grupo de fecha → primer turno de ese grupo
    let turnoIndex: number
    if (esCancelacion && gruposFechaOrdenados.length > 0) {
      const fechaElegida = gruposFechaOrdenados[seleccion - 1]
      turnoIndex = chatbotData.turnos.findIndex((t: any) => (t.fecha || t.Fecha) === fechaElegida)
      if (turnoIndex < 0) turnoIndex = seleccion - 1 // fallback
    } else {
      turnoIndex = seleccion - 1
    }

    if (pendingAction === 'confirm_appointment') {
      // Confirmar asistencia al turno elegido — primero impactar en el sistema externo (proxy)
      const resultadoConfirm = await confirmarTurnoEnProxy(config, chatbotData, turnoIndex, userPhoneNumber)
      await clearFlowState(userPhoneNumber, config.id)

      if (!resultadoConfirm.exito) {
        await sendDirectResponse(
          ctx,
          mensajeFalloConfirmacion(resultadoConfirm.motivo ?? "falla_tecnica", telefonoParaMensajes(config)),
          "confirm_flow_error"
        )
        return true
      }

      const confirmMsg = buildConfirmationMessage(chatbotData, turnoIndex)
      await sendDirectResponse(ctx, confirmMsg, "confirm_flow")

      // Marcar como confirmados el turno elegido y todos los de la misma fecha
      // (el backend confirma todos los turnos de la misma fecha juntos)
      const fechaConfirmada = chatbotData.turnos[turnoIndex]?.fecha || chatbotData.turnos[turnoIndex]?.Fecha
      const updatedTurnosAfterConfirm = (chatbotData.turnos || []).map((t: any, i: number) => {
        const tFecha = t.fecha || t.Fecha
        return (i === turnoIndex || (fechaConfirmada && tFecha === fechaConfirmada))
          ? { ...t, Estado: 'Confirmado', estado: 'Confirmado' }
          : t
      })
      const menuMsgAfterConfirm = await returnPatientToMenu(userPhoneNumber, updatedTurnosAfterConfirm, 'just_confirmed')
      if (menuMsgAfterConfirm) await sendDirectResponse(ctx, menuMsgAfterConfirm, "return_to_menu")

      return true
    }

    // Cancelación (o cancelar+solicitar nuevo) del turno elegido: pedir doble confirmación
    const wantsBookNew = pendingAction === 'cancel_and_book_new_appointment'
    await setFlowState(userPhoneNumber, config.id, {
      type: 'awaiting_cancel_confirmation',
      createdAt: new Date().toISOString(),
      turnoIndex,
      ...(wantsBookNew ? { postCancelAction: 'book_new' as const } : {}),
    })
    const doubleConfirmMsg = buildCancelDoubleConfirmMessage(
      chatbotData,
      turnoIndex,
      wantsBookNew ? 'book_new' : undefined,
    )
    await sendDirectResponse(
      ctx,
      doubleConfirmMsg,
      "cancel_flow",
      wantsBookNew ? CANCEL_TO_REBOOK_BUTTONS : CANCEL_CONFIRM_BUTTONS,
    )
    return true
  }

  // Doble confirmación para cancelar TODOS los turnos del paciente.
  if (flowState.type === 'awaiting_cancel_all_confirmation') {
    if (!chatbotData || !chatbotData.turnos || chatbotData.turnos.length === 0) {
      logger.warn("No hay contexto de turnos para awaiting_cancel_all_confirmation, pasando a OpenAI")
      await clearFlowState(userPhoneNumber, config.id)
      return false
    }

    if (isKeepAppointmentResponse(userMessage)) {
      logger.info("Usuario decide mantener todos los turnos")
      await clearFlowState(userPhoneNumber, config.id)
      await sendDirectResponse(ctx, "Perfecto, mantenemos todos tus turnos agendados. ¿En qué más te puedo ayudar?", "cancel_all_flow")
      return true
    }

    if (!isConfirmCancelResponse(userMessage)) {
      // Respuesta no reconocida: antes de re-mostrar la doble confirmación, probar
      // con el AI Dispatcher (Paso 5a).
      logger.warn("Respuesta no reconocida en awaiting_cancel_all_confirmation", { userMessage })
      if (await tryPendingFlowInterjectionFallback(userPhoneNumber, userMessage, config, value, flags)) {
        return true
      }
      const retryMsg = buildCancelAllDoubleConfirmMessage(chatbotData)
      await sendDirectResponse(ctx, retryMsg, "cancel_all_flow")
      return true
    }

    // Confirmado: cancelar todos los turnos uno por uno vía proxy
    logger.info("Cancelando TODOS los turnos", { total: chatbotData.turnos.length })
    const totalTurnos = chatbotData.turnos.length
    let cancelados = 0
    const fallidos: string[] = []

    for (const turno of chatbotData.turnos) {
      try {
        const proxyPayload = {
          Cliente_Id: config.cliente_id,
          Action: "cancelar_turno",
          fecha: turno?.fecha,
          paciente_datos: {
            dni: chatbotData.paciente?.dni,
          },
        }
        const response = await fetchWithRetry(
          config.proxy,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(proxyPayload),
          },
          TIMEOUTS.PROXY_TIMEOUT,
          { maxRetries: 2, initialDelayMs: 2000, maxDelayMs: 10000, backoffMultiplier: 2 }
        )

        let proxyBody: { success?: boolean; [key: string]: unknown } | null = null
        try {
          const bodyText = await response.text()
          proxyBody = bodyText ? JSON.parse(bodyText) : null
        } catch {
          proxyBody = null
        }

        // Ver la nota de `estadoDeLaCancelacion` en el flujo de uno solo: un
        // turno que ya no estaba en la agenda cuenta como cancelado, no como
        // fallido. Listarlo en `fallidos` le pedía al paciente reintentar la
        // cancelación de un turno que ya no existe.
        if (estadoDeLaCancelacion(proxyBody, { httpOk: response.ok }) !== "falla_tecnica") {
          cancelados++
          if (config.cliente_id) {
            await trackAppointmentEvent({
              clienteId: config.cliente_id,
              phoneNumber: userPhoneNumber,
              eventType: "cancelled",
              timestamp: new Date().toISOString(),
              metadata: { source: "cancel_all", proxyBody },
            })
          }
        } else {
          logger.error("Falló cancelación de un turno en cancelar-todos", undefined, {
            fecha: turno?.fecha,
            httpStatus: response.status,
            body: proxyBody,
          })
          fallidos.push(`${turno?.fecha_formateada || turno?.fecha} a las ${turno?.hora_formateada || turno?.hora}`)
        }
      } catch (error) {
        logger.error("Error al cancelar un turno en cancelar-todos", error as Error)
        fallidos.push(`${turno?.fecha_formateada || turno?.fecha} a las ${turno?.hora_formateada || turno?.hora}`)
      }
    }

    await clearFlowState(userPhoneNumber, config.id)

    if (cancelados === totalTurnos) {
      // Todos cancelados con éxito: limpiar contexto por completo
      await clearAppointmentContext(userPhoneNumber, config.id)
      const successMsg = buildCancelAllSuccessMessage(chatbotData)
      await sendDirectResponse(ctx, successMsg, "cancel_all_flow")
    } else if (cancelados > 0) {
      // Cancelación parcial
      await sendDirectResponse(
        ctx,
        `Cancelamos ${cancelados} de ${totalTurnos} turnos. No pudimos cancelar: ${fallidos.join("; ")}. Por favor intentá de nuevo en unos momentos o comunicate con la clínica.`,
        "cancel_all_flow"
      )
    } else {
      // Ninguno cancelado
      await sendDirectResponse(
        ctx,
        "Hubo un problema al cancelar tus turnos. Por favor intentá de nuevo en unos momentos.",
        "cancel_all_flow"
      )
    }
    return true
  }

  if (flowState.type === 'awaiting_cancel_confirmation') {
    // awaiting_cancel_confirmation siempre necesita chatbotData
    if (!chatbotData) {
      logger.warn("No hay contexto de turno para awaiting_cancel_confirmation, pasando a OpenAI")
      await clearFlowState(userPhoneNumber, config.id)
      return false
    }
    // Usuario responde a "1- Si, cancelar" / "2- No, mantener" (menú clásico) — SALVO
    // que el menú realmente mostrado haya sido el de 3 opciones (menuVariant
    // 'confirmar_cancelar_otro': "1- Confirmar asistencia"/"2- Cancelar"/"3- Otro
    // turno"), donde "2" significa CANCELAR. Sin esta distinción, un "2" al menú de
    // 3 opciones se interpretaba con el mapeo clásico y mantenía el turno por error
    // (caso 26/8/2026, tel. 1139310751).
    const rawDigitCancelConf = userMessage.trim().match(/^([123])\.?$/)?.[1]
    const esVarianteTresOpciones = flowState.menuVariant === 'confirmar_cancelar_otro'
    const respuestaEsCancelar = esVarianteTresOpciones && rawDigitCancelConf
      ? rawDigitCancelConf === '2'
      : isConfirmCancelResponse(userMessage)
    const respuestaEsMantener = esVarianteTresOpciones && rawDigitCancelConf
      ? rawDigitCancelConf === '1'
      : (isKeepAppointmentResponse(userMessage) || isAttendanceAffirmation(userMessage))

    if (respuestaEsCancelar) {
      
      // Llamar al proxy para ejecutar la cancelacion
      try {
        const turnoACancelar = chatbotData.turnos[flowState.turnoIndex || 0]
        const proxyPayload = {
          Cliente_Id: config.cliente_id,
          Action: "cancelar_turno",
          fecha: turnoACancelar?.fecha,
          paciente_datos: {
            dni: chatbotData.paciente?.dni,
          },
        }

        logger.info("Enviando cancelacion al proxy")
        const response = await fetchWithRetry(
          config.proxy,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(proxyPayload),
          },
          TIMEOUTS.PROXY_TIMEOUT,
          { maxRetries: 2, initialDelayMs: 2000, maxDelayMs: 10000, backoffMultiplier: 2 }
        )

        // Leer el body del proxy siempre, independientemente del HTTP status
        let proxyBody: { success?: boolean; [key: string]: unknown } | null = null
        let proxyBodyText = ""
        try {
          proxyBodyText = await response.text()
          proxyBody = proxyBodyText ? JSON.parse(proxyBodyText) : null
        } catch {
          // Si el body no es JSON válido, lo tratamos como fallo
          proxyBody = null
        }
        logger.info("Respuesta del proxy (cancelacion)", {
          httpStatus: response.status,
          body: proxyBody,
        })

        /**
         * ── «Ya no estaba» no es un error (24/11/2026) ─────────────────────
         *
         * Acá se miraba `response.ok && body.success === true`, así que el
         * turno que ya estaba cancelado caía en el mismo lado que un 500 y el
         * paciente recibía "intentá de nuevo en unos momentos". Caso Patricia:
         * lo intentó tres veces y ninguna podía funcionar, porque el turno no
         * iba a volver a la agenda para poder cancelarse de nuevo.
         *
         * Las dos salidas buenas siguen el MISMO camino —el de éxito— y no
         * una rama propia: para el paciente el resultado es idéntico (no tiene
         * ese turno) y lo que sigue es lo mismo (ofrecerle reprogramar, que es
         * justo lo que Patricia estaba haciendo). Es también lo que el prompt
         * del asistente ya hacía en su "EXCEPCIÓN CRÍTICA — CANCELACIÓN
         * IDEMPOTENTE": un cierre positivo y el mismo manejo de
         * reagendamiento que un éxito real. La diferencia queda en el log,
         * que es donde sirve.
         */
        const estadoCancelacion = estadoDeLaCancelacion(proxyBody, { httpOk: response.ok })
        const proxySuccess = estadoCancelacion !== "falla_tecnica"

        if (estadoCancelacion === "ya_no_estaba") {
          logger.info("El turno ya no estaba en la agenda: la cancelación se cierra igual", {
            httpStatus: response.status,
            body: proxyBody,
          })
        }

        if (!proxySuccess) {
          logger.error("El proxy no confirmó la cancelacion", undefined, {
            httpStatus: response.status,
            proxySuccess: proxyBody?.success,
            body: proxyBody,
          })
          // NO limpiar flowState: mantener contexto para reintento o manejo de error
          const ctx: DirectResponseContext = {
            phoneNumberId,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }
          await sendDirectResponse(ctx, "Hubo un problema al cancelar el turno. Por favor intentá de nuevo en unos momentos.", "cancel_proxy_error")
          return true
        }

        // proxySuccess === true garantizado en este punto
        await clearFlowState(userPhoneNumber, config.id)
        // Limpieza selectiva: vacía turnos[] pero preserva paciente + turno_cancelado
        // para que los pre-flows no vean el turno cancelado y el reagendamiento tenga datos
        await clearAppointmentTurnos(userPhoneNumber, config.id, flowState.turnoIndex || 0)

        if (config.cliente_id) {
          const templateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)
          await trackAppointmentEvent({
            clienteId: config.cliente_id,
            phoneNumber: userPhoneNumber,
            eventType: "cancelled",
            timestamp: new Date().toISOString(),
            templateSentAt: templateSentAt || undefined,
            metadata: { source: "direct_flow", proxyBody },
          })
          // El snapshot del turno que se acaba de cancelar viaja con la marca
          // (26/10/2026): es lo que después le dice al sistema de la clínica,
          // en el comentario de `set_turno`, a qué turno reemplaza el nuevo.
          // Se lee DESPUÉS de clearAppointmentTurnos, que es quien lo guarda.
          await markPendingReschedule(config.cliente_id, userPhoneNumber, {
            turnoCancelado: await snapshotDelTurnoCancelado(userPhoneNumber, config.id),
            origen: "whatsapp",
          })
        }

        // Sincronizar el contexto de la conversación: fue sembrado por el template con un
        // bloque [CONTEXTO_COMPLETO_TURNO] del turno ahora CANCELADO. Sin esta actualización,
        // cualquier mensaje libre posterior ("¿podré obtener otro turno?") se responde con
        // un contexto que sigue viendo el turno cancelado como vigente.
        // Best-effort: no bloquea el flujo de éxito.
        //
        // 31/8/2026: antes esto escribía en el thread de OpenAI vía
        // safelyAddMessageToThread — desde el sunset del 26/8 devolvía 404 en cada
        // cancelación (parte de las 774 llamadas muertas que aparecían en los logs).
        // Ahora la nota va al historial propio (lib/openai-responses.ts).
        try {
          {
            const turnoCanceladoThread = chatbotData.turnos[flowState.turnoIndex || 0]
            const cancelUpdateMessage = `[SISTEMA_ACTUALIZACION_TURNO]
El turno que figuraba en el contexto anterior fue CANCELADO exitosamente y YA NO ES VÁLIDO.
IMPORTANTE: Ignorá por completo ese turno cancelado. El paciente NO tiene ningún turno vigente en este momento.
Turno cancelado (solo referencia, NO vigente): ${turnoCanceladoThread?.fecha_formateada || turnoCanceladoThread?.fecha || ""} ${turnoCanceladoThread?.hora_formateada || turnoCanceladoThread?.hora || ""} con ${turnoCanceladoThread?.profesional || ""} en ${turnoCanceladoThread?.sede || ""}.
Si el paciente pregunta por sacar/obtener otro turno, ayudalo a iniciar una NUEVA solicitud de turno; no lo refieras al turno cancelado.
[/SISTEMA_ACTUALIZACION_TURNO]`
            const { appendResponsesContextNote } = await import("./openai-responses")
            await appendResponsesContextNote(config.id, userPhoneNumber, cancelUpdateMessage)
            logger.info("Contexto actualizado tras cancelación (turno ya no vigente)")
          }
        } catch (threadError) {
          logger.error("Error actualizando el contexto tras cancelación", threadError as Error)
        }

        // Si el paciente venía del menú "Cancelar el turno médico y solicitar uno nuevo"
        // (postCancelAction='reschedule'), tras confirmar y cancelar exitosamente
        // redirigimos al flujo de reagendamiento usando turno_cancelado (Sprint 41).
        if (flowState.postCancelAction === 'reschedule') {
          await clearFlowState(userPhoneNumber, config.id)

          // BUGFIX (11/7/2026, caso Belen/1154668024): a diferencia de la rama
          // 'book_new' (más abajo), acá nunca se confirmaba la cancelación —
          // el paciente pasaba directo de "1- Sí, cancelar" a un mensaje de
          // búsqueda de turno nuevo, sin ningún "listo, cancelamos" en el medio.
          // Mismo mensaje/patrón que 'book_new' (transitionToNewBooking=true,
          // ya estamos yendo directo a buscar un turno nuevo).
          const cancelMsg = buildCancellationSuccessMessage(chatbotData, flowState.turnoIndex || 0, false, true)
          await sendDirectResponse(ctx, cancelMsg, "cancel_and_reschedule")

          // Releer contexto actualizado: turnos[] vacío + turno_cancelado seteado
          const updatedChatbotData = await getAppointmentContext(userPhoneNumber, config.id)
          logger.info("Cancelación confirmada, redirigiendo a reagendamiento")
          return {
            type: 'route_to_reagendamiento',
            chatbotData: updatedChatbotData || chatbotData,
            turnoIndex: flowState.turnoIndex || 0,
          }
        }

        // Si el paciente eligió "Cancelar y solicitar uno nuevo" (opción 3 del menú con turnos),
        // tras la cancelación exitosa iniciamos directamente el flujo de reserva de un turno nuevo.
        if (flowState.postCancelAction === 'book_new') {
          logger.info("Cancelacion exitosa, iniciando flujo de reserva nueva (postCancelAction=book_new)")

          // Confirmar la cancelación antes de iniciar la reserva nueva.
          // transitionToNewBooking=true: el paciente ya eligió "cancelar y solicitar uno nuevo",
          // por lo que NO se muestra el menú de reagendamiento (1. Reagendar / 2. No reagendar);
          // en su lugar transicionamos directamente al flujo de reserva (selección de sede).
          const cancelMsg = buildCancellationSuccessMessage(chatbotData, flowState.turnoIndex || 0, false, true)
          await sendDirectResponse(ctx, cancelMsg, "cancel_and_book_new")

          // Recuperar identificadores del paciente desde el cache de detección
          const identified = await getIdentifiedPatient(userPhoneNumber)

          // IMPORTANTE: limpiar el estado de detección de paciente (Sprint 9a) que pudo
          // quedar activo. Si no se borra, el bloque de intercepción evalúa
          // isPatientDetectionFlowActive ANTES que isExistingPatientFlowActive y enruta la
          // próxima selección de sede (ej. "3") a handlePatientDetectionMessage → NLU →
          // OpenAI, que re-saluda y vuelve a pedir el DNI (se pierde el flujo de reserva).
          // clearPatientDetectionFlow además persiste la identidad del paciente por 1h.
          await clearPatientDetectionFlow(userPhoneNumber, config.id)

          // Pasar explícitamente nombre/apellido y obra social en additionalPatientData.
          // IMPORTANTE: clearPatientDetectionFlow (arriba) borró el estado de detección, por lo
          // que initializeExistingPatientFlow ya NO puede recuperar firstName/lastName vía
          // getDetectedPatientInfo. Sin esto, el resumen final "DATOS DEL PACIENTE" queda vacío.
          // chatbotData.paciente tiene nombres + apellido del turno cancelado.
          const bookingResult = await initializeExistingPatientFlow(
            userPhoneNumber,
            identified?.patientId || "",
            identified?.patientName || chatbotData.paciente?.nombres || "",
            identified?.patientDNI || chatbotData.paciente?.dni || "",
            undefined,
            config.cliente_id,
            {
              patientFirstName: chatbotData.paciente?.nombres || undefined,
              patientLastName: chatbotData.paciente?.apellido || undefined,
              obraSocialId: identified?.obraSocialId,
              obraSocialNombre: identified?.obraSocialNombre,
            },
            telefonoParaMensajes(config),
            undefined,
            'whatsapp',
            config.permitirNuevoTurno
          )

          if (bookingResult?.handled && bookingResult.message) {
            await sendExistingPatientResult(ctx, bookingResult, "cancel_and_book_new")
          }
          return true
        }

        const turno = chatbotData.turnos[flowState.turnoIndex || 0]
        const admiteReagendamiento = turno?.admite_reagendamiento !== false && config.permitirReagendamiento !== false
        logger.info("Cancelacion exitosa via proxy", { admiteReagendamiento })

        if (admiteReagendamiento) {
          await setFlowState(userPhoneNumber, config.id, {
            type: 'awaiting_reschedule_choice',
            createdAt: new Date().toISOString(),
            turnoIndex: flowState.turnoIndex || 0
          })
        }

        // Guardar contexto post-acción para mensajes contextuales posteriores
        // Ej: "Está con neumonía" como explicación de por qué canceló
        const turnoIndex = flowState.turnoIndex || 0
        const turnoCancelado = chatbotData.turnos[turnoIndex]
        if (turnoCancelado) {
          await savePostActionContext(userPhoneNumber, config.id, {
            timestamp: Date.now(),
            actionType: "cancellation",
            turno: {
              fecha: turnoCancelado.fecha,
              hora: turnoCancelado.hora,
              profesional: turnoCancelado.profesional || "",
              profesional_id: turnoCancelado.profesional_id?.toString(),
              sede: turnoCancelado.sede || "",
              sede_id: turnoCancelado.sede_id?.toString(),
              direccion: turnoCancelado.direccion,
            },
            paciente: {
              nombres: chatbotData.paciente?.nombres || "",
              apellido: chatbotData.paciente?.apellido || "",
              dni: chatbotData.paciente?.dni,
              telefono: userPhoneNumber,
            },
          })
          logger.info("Contexto post-acción guardado (cancelación)")
        }

        // includeRescheduleOffer usa admiteReagendamiento (ya calculado arriba con el
        // criterio correcto: turno.admite_reagendamiento Y config.permitirReagendamiento).
        // Antes se recalculaba acá sin chequear el toggle, por lo que un cliente con
        // permitirReagendamiento=false igual veía la oferta de reagendar tras cancelar.
        // En los clientes del portal la oferta es un botón suelto y el texto no
        // pide que escriba nada; en el resto sigue el menú numerado de siempre,
        // porque allá el reagendamiento es conversacional y hace falta una
        // forma explícita de salir.
        const ofertaConBoton = usaPortal(config)

        /**
         * Cuando el cliente no permite reagendar, se le dice dónde SÍ puede
         * (3/11/2026).
         *
         * La condición es el switch del cliente y no `admiteReagendamiento`, que
         * además mezcla el `admite_reagendamiento` del turno puntual. Son dos
         * motivos distintos para no ofrecer reagendar y sólo uno significa "por
         * este medio no se reagenda nunca": ver la nota del parámetro en
         * buildCancellationSuccessMessage.
         *
         * Pasa por `telefonoParaMensajes`, así que un cliente con el switch de
         * derivación apagado no muestra el teléfono y el mensaje queda como
         * estaba. Es el mismo criterio que los otros cuarenta mensajes que lo
         * mencionan.
         */
        const contactoParaReagendar =
          config.permitirReagendamiento === false ? telefonoParaMensajes(config) : undefined

        const successMsg = buildCancellationSuccessMessage(
          chatbotData,
          flowState.turnoIndex || 0,
          admiteReagendamiento,
          false,
          ofertaConBoton,
          contactoParaReagendar,
        )

        // ── El enlace va EN este mensaje, no en el siguiente (29/9/2026) ────
        //
        // La oferta era un botón de respuesta rápida: el paciente lo tocaba,
        // eso volvía al bot como un mensaje de texto, y recién ahí salía el
        // mensaje con el enlace. Dos mensajes de la clínica para decir algo
        // que entra en uno, y desde el 1/10 los dos se pagan.
        //
        // Un botón CTA de URL lleva directo al portal sin pasar por nosotros.
        // La contra: WhatsApp no avisa cuando lo tocan, así que perdemos el
        // dato de cuántos siguen desde acá. Se mide del lado del portal, que
        // es donde se mide todo el embudo.
        //
        // Sólo cuando el turno admite reagendamiento: si no, el mensaje es una
        // cancelación a secas y no lleva botón.
        //
        // El enlace sale con el profesional y la sede del turno cancelado,
        // porque el texto promete "con el mismo profesional".
        if (ofertaConBoton && admiteReagendamiento) {
          const cancelado = (chatbotData as any)?.turno_cancelado || turno
          const conEnlace = await derivarAlPortal({
            config,
            phoneNumberId,
            userPhoneNumber,
            intencion: 'nuevo_turno',
            origen: 'conversacion',
            paciente: datosDesdeElContexto(chatbotData),
            cuerpoLiteral: successMsg,
            textoDelBoton: 'Reagendar turno',
            filtros: {
              profesionalId: cancelado?.profesional_id ? String(cancelado.profesional_id) : undefined,
              sedeId: cancelado?.sede_id ? String(cancelado.sede_id) : undefined,
            },
          })

          if (conEnlace) {
            // No queda nada que responder por chat: el botón se va al portal.
            // Dejar `awaiting_reschedule_choice` puesto haría que el próximo
            // mensaje del paciente —"gracias"— se interprete como una elección.
            await clearFlowState(userPhoneNumber, config.id)
            return true
          }
          // Si falló, sigue el mensaje con el botón de respuesta rápida: el
          // camino es más largo pero el paciente no se queda sin salida.
        }

        await sendDirectResponse(
          ctx,
          successMsg,
          "awaiting_cancel_confirmation",
          admiteReagendamiento
            ? ofertaConBoton
              ? RESCHEDULE_OFFER_BOTON_UNICO
              : RESCHEDULE_OFFER_BUTTONS
            : undefined,
        )

        // Si no hay flujo de reagendamiento, el turno quedó cancelado → volver al menú sin él
        if (!admiteReagendamiento) {
          const cancelledIdx = flowState.turnoIndex || 0
          // El backend cancela todos los turnos del mismo día juntos → filtrar por fecha
          const cancelledFecha = chatbotData.turnos[cancelledIdx]?.fecha
          const remainingAfterCancel = (chatbotData.turnos || []).filter((t: any, i: number) => {
            if (i === cancelledIdx) return false
            if (cancelledFecha && (t.fecha || t.Fecha) === cancelledFecha) return false
            return true
          })
          const menuAfterCancel = await returnPatientToMenu(userPhoneNumber, remainingAfterCancel, 'just_cancelled')
          if (menuAfterCancel) await sendDirectResponse(ctx, menuAfterCancel, "return_to_menu")
        }

        return true
      } catch (error) {
        logger.error("Error al cancelar via proxy", error as Error)
        await clearFlowState(userPhoneNumber, config.id)
        return false
      }
    } else if (respuestaEsMantener) {
      // isAttendanceAffirmation: "si si voy!!", "confirmo asisencia", "Confirmar" (botón del
      // template) expresan asistencia → mantener el turno, NUNCA interpretar como cancelación
      // (incidentes 2026-07-05: cancelaciones accidentales que borraron turnos de la base).
      logger.info("Usuario decide mantener turno", {
        via: esVarianteTresOpciones && rawDigitCancelConf ? "menu_3_opciones_digito" : (isKeepAppointmentResponse(userMessage) ? "keep_response" : "attendance_affirmation"),
      })
      await clearFlowState(userPhoneNumber, config.id)

      // El paciente eligió mantener el turno → además de la marca interna, avisamos
      // al proxy de la clínica (Action: "confirmar_turno") para que la asistencia
      // quede confirmada también en su sistema real, no solo en el bot.
      // BUGFIX (11/7/2026, caso Analia/1161982843): antes acá solo se llamaba a
      // markAppointmentConfirmed (marca interna en Redis), a diferencia del flujo de
      // confirmación directa por texto libre (Sprint 14, ~L3507) que sí llama al proxy.
      // Best-effort: si el proxy falla, no bloqueamos ni le mostramos un error al
      // paciente — su pedido real ("no cancelar") ya se cumplió sin tocar el proxy,
      // así que el mensaje solo evita afirmar una confirmación que no ocurrió.
      const turnoAConfirmar = chatbotData.turnos[flowState.turnoIndex || 0]
      let attendanceConfirmedViaProxy = false

      if (config.proxy && turnoAConfirmar?.fecha && chatbotData.paciente?.dni) {
        try {
          const confirmPayload = {
            Cliente_Id: config.cliente_id,
            Action: "confirmar_turno",
            fecha: turnoAConfirmar.fecha,
            paciente_datos: {
              dni: chatbotData.paciente?.dni,
            },
          }
          logger.info("Enviando confirmacion de asistencia al proxy (mantener turno)", { payload: confirmPayload })
          const confirmProxyResponse = await fetchWithRetry(
            config.proxy,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(confirmPayload),
            },
            TIMEOUTS.PROXY_TIMEOUT,
            { maxRetries: 2, initialDelayMs: 2000, maxDelayMs: 10000, backoffMultiplier: 2 }
          )
          let confirmProxyBody: { success?: boolean; [key: string]: unknown } | null = null
          try {
            const confirmProxyBodyText = await confirmProxyResponse.text()
            confirmProxyBody = confirmProxyBodyText ? JSON.parse(confirmProxyBodyText) : null
          } catch {
            confirmProxyBody = null
          }
          attendanceConfirmedViaProxy = confirmProxyResponse.ok && confirmProxyBody?.success === true

          if (attendanceConfirmedViaProxy) {
            if (config.cliente_id) {
              await trackAppointmentEvent({
                clienteId: config.cliente_id,
                phoneNumber: userPhoneNumber,
                eventType: "template_confirmed",
                timestamp: new Date().toISOString(),
                appointmentId: String(turnoAConfirmar?.agenda_id || ""),
                metadata: { method: "keep_appointment_after_cancel_prompt" },
              })
            }
          } else {
            logger.error("El proxy no confirmó la asistencia (mantener turno)", undefined, {
              httpStatus: confirmProxyResponse.status,
              body: confirmProxyBody,
            })
          }
        } catch (proxyError) {
          logger.error("Error enviando confirmacion de asistencia al proxy (mantener turno)", proxyError as Error)
        }
      } else {
        logger.warn("Confirmacion de asistencia al proxy omitida — datos insuficientes", {
          tieneProxy: !!config.proxy,
          tieneFecha: !!turnoAConfirmar?.fecha,
          tieneDni: !!chatbotData.paciente?.dni,
        })
      }

      // Marca interna (evita volver a pedir "Confirmar asistencia" para el mismo turno)
      await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(chatbotData))

      const keepMsg = buildKeepAppointmentMessage(chatbotData, flowState.turnoIndex || 0, attendanceConfirmedViaProxy)
      await sendDirectResponse(ctx, keepMsg, "awaiting_cancel_confirmation")

      // Turno se mantiene → volver al menú con contexto 'just_confirmed' para que NO
      // vuelva a ofrecer cancelar de inmediato (bug reportado 18/8/2026, caso Maria tel.
      // 1138743665: acá faltaba el postActionContext que sí usan las demás 7 llamadas a
      // returnPatientToMenu del archivo — sin él, se mostraba el menú por default, que
      // SÍ ofrece cancelar, justo después de que la paciente pidió explícitamente
      // mantener el turno).
      const menuAfterKeep = await returnPatientToMenu(userPhoneNumber, chatbotData.turnos, 'just_confirmed')
      if (menuAfterKeep) await sendDirectResponse(ctx, menuAfterKeep, "return_to_menu")

      return true
    } else {
      // Respuesta no reconocida como 1/2 - usar NLU contextual si está habilitado
      if (flags.pendingFlowContextualNLU) {
        logger.info("Usando NLU contextual para respuesta no reconocida", { userMessage })
        
        const contextualResult = await handleContextualIntent(
          userMessage,
          flowState,
          chatbotData,
          userPhoneNumber,
          config.id
        )
        
        logger.info("Resultado NLU contextual", {
          intent: contextualResult.detectedIntent,
          action: contextualResult.action,
          confidence: contextualResult.confidence,
        })
        
        // Procesar según la acción determinada
        if (contextualResult.action === "process_as_confirmation") {
          // Tratar como si hubiera dicho "1"
          logger.info("NLU: procesando como confirmación de cancelación")
          // Reusar la lógica de confirmación - llamar recursivamente con "1"
          return handlePendingFlowResponse("1", userPhoneNumber, config, phoneNumberId, value)
        }
        
        if (contextualResult.action === "process_as_rejection") {
          // Tratar como si hubiera dicho "2"
          logger.info("NLU: procesando como rechazo de cancelación")
          return handlePendingFlowResponse("2", userPhoneNumber, config, phoneNumberId, value)
        }
        
        if (contextualResult.action === "maintain_flow_with_response" && contextualResult.contextualResponse) {
          // Enviar respuesta contextual SIN limpiar el estado
          logger.info("NLU: manteniendo flujo con respuesta contextual", {
            intent: contextualResult.detectedIntent,
          })
          await sendDirectResponse(ctx, contextualResult.contextualResponse, "awaiting_cancel_confirmation")
          return true  // Flujo manejado, NO pasar a OpenAI
        }
        
        // action === "abandon_flow" o NLU sin resultado concluyente → antes de
        // re-promptear, darle una pasada al AI Dispatcher (Paso 5a). Nunca abandonar
        // el flujo sin más (evita que el farewell handler u otros capturen el mensaje).
        logger.info("NLU: sin resultado concluyente, probando AI Dispatcher antes de re-mostrar prompt")
        if (await tryPendingFlowInterjectionFallback(userPhoneNumber, userMessage, config, value, flags)) {
          return true
        }
        const retryNluMsg = buildCancelDoubleConfirmMessage(chatbotData, flowState.turnoIndex || 0, flowState.postCancelAction)
        await sendDirectResponse(ctx, retryNluMsg, "awaiting_cancel_confirmation_retry")
        return true
      }

      // Sin NLU contextual: probar AI Dispatcher antes de re-promptear (Paso 5a).
      // Mantener el flow state para que el próximo mensaje vuelva aquí si tampoco resuelve.
      logger.info("Respuesta no reconocida en awaiting_cancel_confirmation, probando AI Dispatcher", { userMessage })
      if (await tryPendingFlowInterjectionFallback(userPhoneNumber, userMessage, config, value, flags)) {
        return true
      }
      const retryMsg = buildCancelDoubleConfirmMessage(chatbotData, flowState.turnoIndex || 0, flowState.postCancelAction)
      await sendDirectResponse(ctx, retryMsg, "awaiting_cancel_confirmation_retry")
      return true
    }
  } else if (flowState.type === 'awaiting_cancel_and_reschedule_confirm') {
    // Menú de 2 opciones mostrado cuando el paciente quiere reagendar con turno activo:
    //   1- Confirmar asistencia al turno médico
    //   2- Cancelar el turno médico y solicitar uno nuevo
    if (!chatbotData) {
      logger.warn("No hay contexto de turno en cancel_and_reschedule, pasando a OpenAI")
      await clearFlowState(userPhoneNumber, config.id)
      return false
    }

    // Determinístico primero (dígito exacto, "cancelar"/"asistir" sin negación); si no
    // reconoce la respuesta, cae en la IA compartida en vez de ceder directo al
    // pipeline general — misma red de seguridad que el resto de las selecciones de
    // opciones del proyecto (ver ai-option-classifier.ts).
    const choice = await resolveCancelAndRescheduleChoice(userMessage)

    if (choice === 'confirm_attendance') {
      // El paciente decidió confirmar asistencia al turno existente.
      // Llamar al proxy PRIMERO (mismo patrón que el flujo de confirmación directo).
      try {
        const turnoAConfirmar = chatbotData.turnos[flowState.turnoIndex || 0]
        const confirmPayload = {
          Cliente_Id: config.cliente_id,
          Action: "confirmar_turno",
          fecha: turnoAConfirmar?.fecha,
          paciente_datos: {
            dni: chatbotData.paciente?.dni,
          },
        }
        logger.info("Enviando confirmacion al proxy (desde menú reagendar)")
        const response = await fetchWithRetry(
          config.proxy,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(confirmPayload),
          },
          TIMEOUTS.PROXY_TIMEOUT,
          { maxRetries: 2, initialDelayMs: 2000, maxDelayMs: 10000, backoffMultiplier: 2 }
        )

        let proxyBody: { success?: boolean; [key: string]: unknown } | null = null
        try {
          const bodyText = await response.text()
          proxyBody = bodyText ? JSON.parse(bodyText) : null
        } catch {
          proxyBody = null
        }

        const proxySuccess = response.ok && proxyBody?.success === true

        await clearFlowState(userPhoneNumber, config.id)

        if (!proxySuccess) {
          logger.error("El proxy no confirmó el turno (menú reagendar)", undefined, {
            httpStatus: response.status,
            body: proxyBody,
          })
          await sendDirectResponse(ctx, "Hubo un problema al confirmar tu turno. Por favor intentá de nuevo en unos momentos.", "cancel_reschedule_confirm_error")
          return true
        }

        await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(chatbotData))

        const confirmMsg = buildConfirmationMessage(chatbotData, flowState.turnoIndex || 0)
        await sendDirectResponse(ctx, confirmMsg, "awaiting_cancel_and_reschedule_confirm")

        // Marcar turno como confirmado → volver al menú
        const turnoIdxCR = flowState.turnoIndex || 0
        const updatedTurnosCR = (chatbotData.turnos || []).map((t: any, i: number) =>
          i === turnoIdxCR ? { ...t, Estado: 'Confirmado', estado: 'Confirmado' } : t
        )
        const menuAfterCR = await returnPatientToMenu(userPhoneNumber, updatedTurnosCR, 'just_confirmed')
        if (menuAfterCR) await sendDirectResponse(ctx, menuAfterCR, "return_to_menu")

        return true
      } catch (error) {
        logger.error("Error al confirmar via proxy (menú reagendar)", error as Error)
        await clearFlowState(userPhoneNumber, config.id)
        await sendDirectResponse(ctx, "Hubo un problema al confirmar tu turno. Por favor intentá de nuevo en unos momentos.", "cancel_reschedule_confirm_error")
        return true
      }

    } else if (choice === 'cancel_and_reschedule') {
      // El paciente eligió "Cancelar el turno médico y solicitar uno nuevo".
      // NO cancelamos todavía: primero pedimos doble confirmación de la cancelación
      // (igual que el flujo de cancelación normal). Recién cuando el paciente confirma,
      // el handler de 'awaiting_cancel_confirmation' cancela vía proxy y, gracias a
      // postCancelAction='reschedule', redirige al flujo de reagendamiento.
      const turnoIndex = flowState.turnoIndex || 0
      // 8/9/2026: en el menú "1- Sí, confirmo / 2- No, quiero cancelar" (variante
      // confirmar_o_cancelar, ver buildAskExplicitConfirmationMessage) el "2" es
      // una cancelación a secas — el paciente NO pidió otro turno. Encadenar el
      // reagendamiento ahí lo metería en un flujo de reserva que no pidió. En el
      // menú original ("cancelar el turno y solicitar uno nuevo") sí corresponde.
      const postCancel = flowState.menuVariant === 'confirmar_o_cancelar' ? undefined : 'reschedule' as const
      await setFlowState(userPhoneNumber, config.id, {
        type: 'awaiting_cancel_confirmation',
        createdAt: new Date().toISOString(),
        turnoIndex,
        ...(postCancel ? { postCancelAction: postCancel } : {}),
      })
      const doubleConfirmMsg = buildCancelDoubleConfirmMessage(chatbotData, turnoIndex, postCancel)
      await sendDirectResponse(ctx, doubleConfirmMsg, "cancel_and_reschedule", postCancel ? CANCEL_TO_REBOOK_BUTTONS : CANCEL_CONFIRM_BUTTONS)
      return true

    } else {
      // Respuesta no reconocida como 1/2 → pasar a OpenAI
      logger.info("Respuesta de cancel_and_reschedule no reconocida, pasando a OpenAI", { userMessage })
      await clearFlowState(userPhoneNumber, config.id)
      return false
    }

  } else if (flowState.type === 'awaiting_reschedule_choice') {
    const choice = isRescheduleChoice(userMessage)
    
    if (choice === 'reschedule') {
      // Para reagendar necesitamos chatbotData; si no está disponible, pasar a OpenAI
      if (!chatbotData) {
        logger.warn("No hay contexto de turno para reagendamiento, pasando a OpenAI")
        await clearFlowState(userPhoneNumber, config.id)
        return false
      }
      logger.info("Usuario quiere reagendar - switch a asistente de reagendamiento")
      await clearFlowState(userPhoneNumber, config.id)

      // ── Clientes del portal: sacar el turno nuevo en la pantalla ───────────
      //
      // Acá el turno viejo YA está cancelado. Lo que viene es armar uno nuevo
      // —sede, especialidad, profesional, día, horario—, que por chat son
      // cinco o seis mensajes más. Ése es exactamente el gasto que el portal
      // existe para evitar, y el motivo por el que "Cancelar y solicitar uno
      // nuevo" del menú también deriva.
      //
      // La intención es `nuevo_turno` y no `reagendar`: no hay turno que
      // reprogramar, se canceló hace un segundo. Mandar `reagendar` haría que
      // el portal busque un turno que no existe. `datosDesdeElContexto` trae
      // la identidad del paciente —que `clearAppointmentTurnos` preserva a
      // propósito— así que no vuelve a pedirle el DNI.
      //
      // Si la derivación falla, sigue el camino conversacional de abajo.
      if (usaPortal(config)) {
        // ── El enlace llega con el profesional puesto (29/9/2026) ───────────
        //
        // El mensaje dice "reagendar con el mismo profesional". Sin estos
        // filtros el portal le preguntaba sede, tipo de búsqueda y
        // profesional otra vez, o sea que el texto prometía algo que la
        // pantalla no hacía.
        //
        // Salen de `turno_cancelado`, que `clearAppointmentTurnos` guarda al
        // vaciar los turnos justamente para esto. Van en la query string y no
        // en el token: así el "Volver" del portal los saca igual que a los
        // que el paciente eligió a mano, y el que prefiere otro profesional
        // puede cambiarlo.
        const cancelado = (chatbotData as any)?.turno_cancelado
        const derivado = await derivarAlPortal({
          config,
          phoneNumberId,
          userPhoneNumber,
          intencion: 'nuevo_turno',
          origen: 'conversacion',
          paciente: datosDesdeElContexto(chatbotData),
          filtros: {
            profesionalId: cancelado?.profesional_id ? String(cancelado.profesional_id) : undefined,
            sedeId: cancelado?.sede_id ? String(cancelado.sede_id) : undefined,
          },
        })
        if (derivado) return true
      }

      return {
        type: 'route_to_reagendamiento',
        chatbotData,
        turnoIndex: flowState.turnoIndex || 0
      }
    } else if (choice === 'no_reschedule') {
      // No reagendar: turno fue cancelado previamente → volver al menú sin él
      logger.info("Usuario no quiere reagendar")
      await clearFlowState(userPhoneNumber, config.id)
      const noRescheduleMsg = chatbotData
        ? buildNoRescheduleMessage(chatbotData)
        : buildNoRescheduleMessageFallback()
      await sendDirectResponse(ctx, noRescheduleMsg, "awaiting_reschedule_choice")

      // Remover el turno cancelado del estado y volver al menú
      // El backend cancela todos los turnos del mismo día juntos → filtrar por fecha
      const cancelledIdxNR = flowState.turnoIndex || 0
      const cancelledFechaNR = chatbotData?.turnos?.[cancelledIdxNR]?.fecha
      const remainingAfterNR = chatbotData
        ? (chatbotData.turnos || []).filter((t: any, i: number) => {
            if (i === cancelledIdxNR) return false
            if (cancelledFechaNR && (t.fecha || t.Fecha) === cancelledFechaNR) return false
            return true
          })
        : []
      const menuAfterNR = await returnPatientToMenu(userPhoneNumber, remainingAfterNR, 'just_cancelled')
      if (menuAfterNR) await sendDirectResponse(ctx, menuAfterNR, "return_to_menu")

      return true
    } else {
      // Respuesta no reconocida como 1/2 - usar NLU contextual si está habilitado
      if (flags.pendingFlowContextualNLU) {
        logger.info("Usando NLU contextual para respuesta de reagendamiento no reconocida", { userMessage })
        
        const contextualResult = await handleContextualIntent(
          userMessage,
          flowState,
          chatbotData,
          userPhoneNumber,
          config.id
        )
        
        logger.info("Resultado NLU contextual (reagendamiento)", {
          intent: contextualResult.detectedIntent,
          action: contextualResult.action,
          confidence: contextualResult.confidence,
        })
        
        // Procesar según la acción determinada
        if (contextualResult.action === "process_as_confirmation") {
          // Tratar como si hubiera dicho "1" (reagendar)
          logger.info("NLU: procesando como confirmación de reagendamiento")
          return handlePendingFlowResponse("1", userPhoneNumber, config, phoneNumberId, value)
        }
        
        if (contextualResult.action === "process_as_rejection") {
          // Tratar como si hubiera dicho "2" (no reagendar)
          logger.info("NLU: procesando como rechazo de reagendamiento")
          return handlePendingFlowResponse("2", userPhoneNumber, config, phoneNumberId, value)
        }
        
        if (contextualResult.action === "maintain_flow_with_response" && contextualResult.contextualResponse) {
          // Enviar respuesta contextual SIN limpiar el estado
          logger.info("NLU: manteniendo flujo de reagendamiento con respuesta contextual", {
            intent: contextualResult.detectedIntent,
          })
          await sendDirectResponse(ctx, contextualResult.contextualResponse, "awaiting_reschedule_choice")
          return true
        }
        
        // action === "abandon_flow" o fallback
        logger.info("NLU: abandonando flujo de reagendamiento", { reason: contextualResult.reasoning })
        await clearFlowState(userPhoneNumber, config.id)
        return false
      }
      
      // Sin NLU contextual, comportamiento original
      logger.info("Respuesta de reagendamiento no reconocida, pasando a OpenAI", { userMessage })
      await clearFlowState(userPhoneNumber, config.id)
      return false
    }
  }

  return false
}

/**
 * Router de intención — Incremento 1: dispatcher PRIMARIO cuando NO hay flujo activo.
 *
 * Con intentRouterFull ON y sin ningún flujo determinístico activo, el AI Dispatcher
 * decide primero (antes de la cascada de interceptores de regex). Reproduce el
 * subconjunto de acciones del dispatcher que aplican sin flujo activo.
 *
 * Devuelve true si manejó el mensaje (el caller debe retornar); false para ceder al
 * pipeline normal (passthrough / continuar_flujo_activo / error).
 *
 * NOTA: duplica temporalmente parte del bloque tardío del AI Dispatcher. Se unifica en
 * el Incremento 5 (limpieza), cuando el router cubra todos los estados.
 */
/**
 * Reserva para un familiar: cambia la fase de detección a awaiting_familiar_dni y pide
 * el DNI del familiar. Devuelve true si había detección activa (se pudo activar el modo
 * familiar); false si no (el caller cae al comportamiento normal).
 */
async function requestFamiliarDni(
  userPhoneNumber: string,
  config: any,
  ctxDirect: DirectResponseContext,
): Promise<boolean> {
  // ── El DNI del familiar se pide ACÁ, no en el portal (28/10/2026) ────────
  //
  // Hasta hoy, con el portal encendido esta función mandaba el enlace de una y
  // el DNI lo pedía el portal. La idea era razonable —el familiar es otra
  // persona y el portal sabe buscar SU ficha—, pero tenía una consecuencia que
  // se vio en un caso real: la paciente escribió "turno para mi mamá" con el
  // DNI y el nombre en el mismo mensaje, recibió un enlace, salió de WhatsApp,
  // cargó el DNI y el portal le contestó "los turnos de PAMI se gestionan por
  // teléfono". Un viaje entero para enterarse de algo que sabíamos antes de
  // mandarlo.
  //
  // Ahora el DNI se pregunta en el chat —como cuando el portal está apagado— y
  // con la ficha del familiar en la mano se decide: si su obra social no saca
  // turnos online se responde acá mismo; si puede, recién entonces va el
  // enlace, y con sus datos ya cargados. Ver el bloque `familiar_dni_pending`.
  //
  // La compuerta de obra social de `derivarAlPortal` sigue excluyendo a
  // `familiar` a propósito: la que ella conoce es la de quien escribe. La del
  // familiar se chequea donde se la conoce, que es después de resolver el DNI.
  const ok = await updatePatientDetectionPhase(userPhoneNumber, 'awaiting_familiar_dni')
  if (!ok) return false
  const { buildFamiliarDNIRequestMessage } = await import('./conversation-state/patient-detection/patient-templates')
  await sendDirectResponse(ctxDirect, buildFamiliarDNIRequestMessage(), 'router-familiar-dni')
  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
  return true
}

/**
 * FALLBACK (incidente 2026-07-06): reconstruye el contexto de turno consultando el
 * backend por teléfono cuando el contexto de Redis expiró (TTL 48h, pero los pacientes
 * escriben días después del template de recordatorio).
 *
 * Sin esto, un paciente con turno vigente que escribe "quiero cancelar" días después
 * recibía "No encontré un turno activo para cancelar" en loop, quedaba convencido de
 * haber cancelado, y el turno seguía activo en la base.
 *
 * Consulta get_paciente por teléfono → turnos_proximos (los turnos REALES del sistema),
 * arma el ChatbotData y lo persiste en Redis para el resto del flujo.
 *
 * Devuelve null si: no hay cliente_id, el paciente no existe, hay MÚLTIPLES pacientes
 * con el mismo teléfono (no se puede adivinar cuál es — requiere DNI), o no tiene
 * turnos activos. En esos casos el mensaje "no encontré turno" sí es correcto.
 */
async function rebuildAppointmentContextFromBackend(
  userPhoneNumber: string,
  config: any,
): Promise<ChatbotData | null> {
  if (!config.cliente_id) return null
  try {
    const resp = await buscarPaciente(config.cliente_id, { telefono: userPhoneNumber })
    if (!resp.exito || !resp.datos) {
      console.log(`[CANCEL-FALLBACK] Paciente no encontrado por teléfono en backend (${userPhoneNumber})`)
      return null
    }

    const datos: any = resp.datos
    // Múltiples pacientes con el mismo teléfono → no adivinar sobre qué turno operar
    if (datos.warning === 'pacientes_multiples' || Array.isArray(datos.pacientes)) {
      console.log(`[CANCEL-FALLBACK] Múltiples pacientes con el mismo teléfono — no se reconstruye contexto`)
      return null
    }

    const paciente: any = Array.isArray(datos) ? datos[0] : datos
    if (!paciente) return null

    /**
     * ── Un resultado único no quiere decir que sea el paciente (13/11/2026) ──
     *
     * La guarda de arriba cubre el caso en que el backend AVISA que hay varios
     * pacientes con ese teléfono. El caso que faltaba es el contrario y es más
     * común: devuelve uno solo, con cara de respuesta correcta, y no es la
     * persona de la que estábamos hablando.
     *
     * Pasa porque esta búsqueda es por teléfono contra la tabla `pacientes`, y:
     *
     *  · un teléfono es de una familia —una madre saca turno para sus dos
     *    hijos, alguien saca uno para un conocido—;
     *  · los recordatorios salen de `agenda`, y un paciente que nunca se
     *    atendió todavía no está en `pacientes`. Entonces la búsqueda
     *    encuentra al familiar que sí está, y lo adopta.
     *
     * Así se confirmó el turno de Rosana (DNI 16715916) con el DNI 20755823.
     *
     * Si ya sabemos de qué paciente venimos hablando y el que vino es otro, no
     * se pisa lo que sabemos: se devuelve `null`, que los llamadores ya
     * manejan diciendo "no encontramos tu turno, comunicate con nosotros". Es
     * peor operar sobre el turno de otra persona —sobre todo cancelándolo—
     * que admitir que no lo pudimos identificar.
     */
    const dniEncontrado = String(paciente.Nrodoc || paciente.dni || "").trim()
    const contextoPrevio = await getAppointmentContext(userPhoneNumber, config.id)
    const dniConocido = String(contextoPrevio?.paciente?.dni || "").trim()

    if (dniConocido && dniEncontrado && dniConocido !== dniEncontrado) {
      console.warn(
        `[CANCEL-FALLBACK] El paciente que devuelve el backend para ${userPhoneNumber} ` +
          `(DNI ${dniEncontrado}) no es el que veníamos atendiendo (DNI ${dniConocido}): ` +
          `teléfono compartido o paciente que todavía no está en «pacientes». No se reconstruye.`,
      )
      return null
    }

    const turnosRaw: any[] = (resp as any).turnosProximos || []
    const turnosActivos = turnosRaw.filter((t: any) => {
      const estado = String(t.Estado ?? t.estado ?? '').trim().toLowerCase()
      return estado !== 'cancelado'
    })
    // Cirugías: se mapean ANTES del corte por "sin turnos activos" (10/9/2026).
    // Antes ese early-return descartaba la respuesta entera, incluidas las
    // cirugías que acabábamos de traer en la misma llamada. Caso María Gladys
    // Noguera (tel. 1169503625): tenía turnos_proximos vacío y una cirugía
    // agendada para el día siguiente; el log decía "Paciente sin turnos activos"
    // y el sistema seguía como si no supiéramos nada de ella.
    //
    // Copia campo por campo a propósito: la respuesta trae `observ` con notas
    // clínicas internas que no deben propagarse (ver CirugiaSnapshot).
    const cirugiasRaw: any[] = ((resp as any).turnosQx || (datos as any).turnos_qx || []) as any[]
    const cirugias = cirugiasRaw.map((qx: any) => ({
      fecha: qx.fecha || qx.Fecha || '',
      hora: qx.hora || qx.Hora || '',
      cirugia_nombre: qx.cirugia_nombre || '',
      cirujano: qx.cirujano || '',
      Estado_Texto: qx.Estado_Texto || '',
    }))

    if (turnosActivos.length === 0) {
      // Sin turnos médicos pero CON cirugía: igual hay que devolver contexto, o
      // el sistema le responde a ciegas. Los callers que necesitan un turno
      // médico ya validan `turnos.length` (ver startCancelDoubleConfirm).
      if (cirugias.length > 0) {
        const soloCirugias: ChatbotData = {
          paciente: {
            nombres: (paciente.Nombres || paciente.nombres || paciente.nombre || 'Paciente').trim(),
            apellido: (paciente.Apellido || paciente.apellido || '').trim(),
            dni: dniEncontrado,
            telefono: userPhoneNumber,
          },
          turnos: [],
          turnos_qx: cirugias,
          cantidad_turnos: 0,
          cantidad_cirugias: cirugias.length,
          tiene_cirugias: true,
          cirugias_verificadas: true,
          sede_id: '',
          clinica: config.displayName || 'Clínica',
          tipo_mensaje: 'user_initiated',
        }
        await saveAppointmentContext(userPhoneNumber, config.id, soloCirugias)
        console.log(`[CANCEL-FALLBACK] Sin turnos médicos, pero ${cirugias.length} cirugía(s) agendada(s)`)
        return soloCirugias
      }
      console.log(`[CANCEL-FALLBACK] Paciente sin turnos activos en backend`)
      return null
    }

    const primerTurno = turnosActivos[0]
    const chatbotData: ChatbotData = {
      paciente: {
        nombres: (paciente.Nombres || paciente.nombres || paciente.nombre || 'Paciente').trim(),
        apellido: (paciente.Apellido || paciente.apellido || '').trim(),
        // Ya viene sin los espacios con que la API rellena los campos. Un DNI
        // como " 20755823" no coincide con nada del otro lado.
        dni: dniEncontrado,
        telefono: userPhoneNumber,
        obra_social_id: (paciente.Deudor_Id || paciente.deudor_id || '').toString() || undefined,
        obra_social_nombre: (paciente.Deudor_Nombre || paciente.deudor_nombre || '').toString() || undefined,
      },
      turnos: turnosActivos.map((t: any): ChatbotDataTurno => ({
        fecha: t.Fecha || t.fecha,
        fecha_formateada: t.Fecha || t.fecha,
        hora: t.Hora || t.hora,
        hora_formateada: (t.Hora || t.hora || '').substring(0, 5),
        profesional: t.Profesional_Nombre || t.profesional || '',
        profesional_id: t.Profesional_Id || t.profesional_id || '',
        sede: t.Centro_Nombre || t.sede || '',
        sede_id: t.Sede_Id || t.sede_id || '',
        direccion: t.Direccion || t.direccion || '',
        agenda_id: t.Agenda_Id || t.agenda_id || '',
        admite_reagendamiento: t.admite_reagendamiento || false,
        tipo: t.Motivo_Nombre || t.tipo || 'consulta',
        estado: t.Estado || t.estado || '',
      })),
      cantidad_turnos: turnosActivos.length,
      // Cirugías programadas (8/9/2026, caso María García): get_paciente las
      // devuelve en turnos_qx, pero el payload del recordatorio venía con el
      // array vacío. Ya vienen mapeadas más arriba, sin el campo `observ`.
      turnos_qx: cirugias,
      cantidad_cirugias: cirugias.length,
      tiene_cirugias: cirugias.length > 0,
      cirugias_verificadas: true,
      sede_id: primerTurno.Sede_Id || primerTurno.sede_id || '',
      clinica: config.displayName || 'Clínica',
      tipo_mensaje: 'user_initiated',
    }

    // Persistir para que el resto del flujo (doble confirmación, proxy, reagendamiento)
    // encuentre el contexto como si viniera del template
    await saveAppointmentContext(userPhoneNumber, config.id, chatbotData)
    console.log(`[CANCEL-FALLBACK] Contexto reconstruido desde backend: ${turnosActivos.length} turno(s) activo(s)`)
    return chatbotData
  } catch (error) {
    console.error(`[CANCEL-FALLBACK] Error reconstruyendo contexto desde backend:`, error)
    return null
  }
}

/**
 * Completa el contexto del turno con las CIRUGÍAS del paciente (8/9/2026).
 *
 * El payload del recordatorio llega con `turnos_qx: []` aunque el paciente tenga
 * una cirugía programada: el caso que lo destapó es María García (tel.
 * 1133550488), que avisó que se operaba el día anterior a su turno — que era
 * justamente el control postoperatorio — y el bot no tenía forma de saberlo.
 * `get_paciente` sí la devuelve.
 *
 * Se consulta UNA sola vez por contexto: el resultado se persiste con el flag
 * `cirugias_verificadas`, así que el resto de la conversación lo reusa sin
 * volver a pegarle al backend. No alcanza con mirar si `turnos_qx` está vacío
 * — el recordatorio lo manda vacío igual — por eso el flag es explícito.
 *
 * Es best-effort: si la consulta falla, se devuelve el contexto tal cual estaba.
 * Nunca conviene romper la conversación por un dato accesorio.
 */
async function enriquecerContextoConCirugias(
  userPhoneNumber: string,
  config: any,
  appointmentCtx: ChatbotData | null,
): Promise<ChatbotData | null> {
  if (!appointmentCtx || !config.cliente_id) return appointmentCtx
  if (appointmentCtx.cirugias_verificadas) return appointmentCtx

  try {
    const dni = appointmentCtx.paciente?.dni
    // El DNI identifica a UNA persona; el teléfono puede estar compartido por
    // varios pacientes (familias). Se prefiere el DNI cuando está.
    const resp = dni
      ? await buscarPaciente(config.cliente_id, { dni })
      : await buscarPaciente(config.cliente_id, { telefono: userPhoneNumber })

    if (!resp.exito) {
      console.log('[CIRUGIAS] No se pudo verificar cirugías — se sigue sin ellas')
      return appointmentCtx
    }

    const crudas: any[] = (resp.turnosQx as any[]) || []
    // Copia campo por campo: la respuesta trae `observ` con notas clínicas
    // internas del paciente que NO deben propagarse al contexto ni al prompt.
    const cirugias = crudas.map((qx: any) => ({
      fecha: qx.fecha || qx.Fecha || '',
      hora: qx.hora || qx.Hora || '',
      cirugia_nombre: qx.cirugia_nombre || '',
      cirujano: qx.cirujano || '',
      Estado_Texto: qx.Estado_Texto || '',
    }))

    const enriquecido: ChatbotData = {
      ...appointmentCtx,
      turnos_qx: cirugias,
      cantidad_cirugias: cirugias.length,
      tiene_cirugias: cirugias.length > 0,
      cirugias_verificadas: true,
    }

    await saveAppointmentContext(userPhoneNumber, config.id, enriquecido)
    console.log(`[CIRUGIAS] Contexto enriquecido: ${cirugias.length} cirugía(s) programada(s)`)
    return enriquecido
  } catch (error) {
    console.error('[CIRUGIAS] Error verificando cirugías (se continúa sin ellas):', error)
    return appointmentCtx
  }
}

/**
 * Inicia la doble confirmación de cancelación correctamente: setea el flowState
 * `awaiting_cancel_confirmation` (que reconoce handlePendingFlowResponse para procesar
 * el "1"/"2") y envía el mensaje con el builder correcto + botones.
 *
 * Si el contexto de Redis expiró, hace fallback al backend (get_paciente por teléfono)
 * para reconstruirlo con los turnos reales del sistema.
 *
 * Devuelve false si no hay turno activo NI en Redis NI en backend (el caller decide el fallback).
 */
/**
 * ¿De quién es esta gestión? (13/11/2026)
 *
 * Con varios pacientes en el mismo teléfono, un mensaje de texto libre no dice
 * de quién es. El botón de un recordatorio sí —viene atado a su mensaje, ver
 * `turnoDelMensajeTocado`— pero "puedo tomar otro turno?" no.
 *
 * Hasta hoy se asumía el paciente del último recordatorio. En la prueba del
 * 13/11 eso ofreció cancelarle el turno de Testdos a alguien que estaba
 * escribiendo como Testuno, con el nombre del otro en el mensaje.
 *
 * Ahora se pregunta. El estado queda en `awaiting_dni_for_disambiguation`, el
 * mismo que ya resolvía el caso en que la API avisa `pacientes_multiples`, así
 * que la respuesta del paciente —su documento o su nombre— sigue el camino que
 * ya estaba probado.
 *
 * Devuelve true si preguntó, y entonces el llamador no hace nada más.
 *
 * Con un solo paciente en el teléfono —la enorme mayoría— esto cuesta una
 * lectura a Redis y no cambia nada.
 */
async function hayQuePreguntarDeQuienEs(
  userPhoneNumber: string,
  config: any,
  ctxDirect: DirectResponseContext,
): Promise<boolean> {
  try {
    const pacientes = await pacientesDelTelefono(config.id, userPhoneNumber)
    if (pacientes.length < 2) return false

    // Ya se identificó después del último recordatorio: sabemos quién es.
    const quien = await quienEstaEscribiendo(config.id, userPhoneNumber)
    if (quien) return false

    const pedido = await pedirDniParaDesambiguar(userPhoneNumber, pacientes, {
      escalationPhoneNumber: config.escalationPhoneNumber,
    })
    if (!pedido) return false

    console.log(
      `[RECORDATORIO] ${userPhoneNumber} tiene ${pacientes.length} pacientes y el mensaje no viene de ` +
        `ningún recordatorio: se pide el DNI antes de gestionar`,
    )

    await sendDirectResponse(
      ctxDirect,
      buildMultiplePatientGreeting(pacientes, config.displayName),
      "varios-pacientes-pide-dni",
    )
    await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
    return true
  } catch (error) {
    // Ante una falla se sigue como antes: es mejor gestionar con el contexto
    // que tenemos que dejar al paciente sin respuesta.
    console.warn("[RECORDATORIO] No se pudo decidir si preguntar de quién es la gestión:", error)
    return false
  }
}

async function startCancelDoubleConfirm(
  userPhoneNumber: string,
  config: any,
  ctxDirect: DirectResponseContext,
  postCancelAction?: 'reschedule',
): Promise<boolean> {
  // Restricción por configuración del cliente (WhatsAppConfig.permitirCancelacion,
  // default true). Las 3 variantes que llegan acá (cancelar, cancelar+reagendar,
  // cancelar+solicitar nuevo) empiezan cancelando el turno, así que se corta acá
  // antes de iniciar la doble confirmación.
  if (config.permitirCancelacion === false) {
    await sendDirectResponse(
      ctxDirect,
      `Actualmente no es posible cancelar turnos por este medio.\n\n` +
        fraseDerivacion('Para cancelar tu turno, por favor contactanos', telefonoParaMensajes(config)),
      "cancelacion-no-permitida",
    )
    await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
    return true
  }

  let chatbotData = await getAppointmentContext(userPhoneNumber, config.id)

  // Antes de operar sobre cualquier turno: si el teléfono tiene varios
  // pacientes y no sabemos quién escribe, se pregunta. Ver la nota de
  // `hayQuePreguntarDeQuienEs`.
  if (await hayQuePreguntarDeQuienEs(userPhoneNumber, config, ctxDirect)) return true

  // Fallback: contexto de Redis expirado → consultar el backend (fuente de verdad)
  if (!chatbotData || !chatbotData.turnos || chatbotData.turnos.length === 0) {
    chatbotData = await rebuildAppointmentContextFromBackend(userPhoneNumber, config)
  }
  if (!chatbotData || !chatbotData.turnos || chatbotData.turnos.length === 0) return false

  // Varios turnos en fechas distintas → el paciente debe elegir sobre cuál operar
  // (mismo criterio que el flujo de detección: turnos de la misma fecha se cancelan juntos)
  const allSameDate = chatbotData.turnos.every(
    (t: any) => (t.fecha || (t as any).Fecha) === (chatbotData!.turnos[0].fecha || (chatbotData!.turnos[0] as any).Fecha)
  )
  if (chatbotData.turnos.length > 1 && !allSameDate) {
    const pendingAction = postCancelAction === 'reschedule'
      ? ('cancel_and_book_new_appointment' as const)
      : ('cancel_appointment' as const)
    await setFlowState(userPhoneNumber, config.id, {
      type: 'awaiting_turno_selection',
      createdAt: new Date().toISOString(),
      pendingAction,
    })
    const selectionMsg = buildTurnoSelectionMessage(chatbotData, pendingAction)
    await sendDirectResponse(ctxDirect, selectionMsg, "router-cancel-turno-selection")
    await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
    return true
  }

  const turnoIndex = 0
  await setFlowState(userPhoneNumber, config.id, {
    type: 'awaiting_cancel_confirmation',
    createdAt: new Date().toISOString(),
    turnoIndex,
    ...(postCancelAction ? { postCancelAction } : {}),
  } as any)
  const msg = buildCancelDoubleConfirmMessage(chatbotData, turnoIndex, postCancelAction)
  await sendDirectResponse(
    ctxDirect,
    msg,
    "router-cancel-confirm",
    postCancelAction ? CANCEL_TO_REBOOK_BUTTONS : CANCEL_CONFIRM_BUTTONS,
  )
  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
  return true
}

/** Limpia todos los flujos activos (para finalizar/abandonar la conversación). */
async function clearActiveFlows(userPhoneNumber: string, config: any): Promise<void> {
  await Promise.all([
    clearNewPatientFlow(userPhoneNumber, config.id).catch(() => {}),
    clearExistingPatientFlow(userPhoneNumber).catch(() => {}),
    clearPatientDetectionFlow(userPhoneNumber, config.id).catch(() => {}),
    clearFlowState(userPhoneNumber, config.id).catch(() => {}),
  ])
}

/**
 * Motivos de derivación a atención humana que se le ofrecen al paciente.
 * La clave es el número que el paciente responde; el valor es el texto que se
 * guarda como `reason` de la sesión y se muestra en el panel de atención.
 */
const HUMAN_SUPPORT_REASONS: Record<
  string,
  { label: string; short: string; priority: "low" | "medium" | "high" }
> = {
  "1": { label: "Consulta sobre cobertura de obra social, pagos o facturación", short: "Obra social / pagos", priority: "medium" },
  "2": { label: "Solicitud o consulta sobre recetas", short: "Recetas", priority: "medium" },
  "3": { label: "Solicitud o consulta sobre estudios", short: "Estudios", priority: "medium" },
  "4": { label: "Consulta sobre cirugías", short: "Cirugías", priority: "medium" },
  "5": { label: "Consulta urgente (guardia oftalmológica)", short: "Urgencia / guardia", priority: "high" },
  "6": { label: "Otro motivo", short: "Otro motivo", priority: "medium" },
}

/** Cuerpo de texto del menú de motivos (también sirve de fallback si falla la lista). */
function buildHumanSupportReasonMenu(): string {
  const opciones = Object.entries(HUMAN_SUPPORT_REASONS)
    .map(([num, { label }]) => `${num}. ${label}`)
    .join("\n")
  return (
    `Para derivarte con la persona indicada, contame el motivo de tu consulta:\n\n` +
    `${opciones}\n\n` +
    `Respondé con el número de la opción o seleccionala desde la lista "ver opciones".`
  )
}

/** Filas del menú de motivos para el mensaje de lista de WhatsApp (title ≤24, description ≤72). */
function buildHumanSupportReasonRows(): Array<{ id: string; title: string; description?: string }> {
  return Object.entries(HUMAN_SUPPORT_REASONS).map(([id, { short, label }]) => ({
    id,
    title: `${id}. ${short}`,
    description: label,
  }))
}

/**
 * Envía el menú de motivos como mensaje de lista de WhatsApp (botón "ver opciones").
 * Si la lista falla, cae a texto plano con el mismo cuerpo.
 */
async function sendHumanSupportReasonMenu(
  phoneNumberId: string,
  accessToken: string,
  to: string,
  configId: string,
): Promise<void> {
  const body = buildHumanSupportReasonMenu()
  try {
    await sendWhatsAppList(phoneNumberId, accessToken, to, body, "ver opciones", buildHumanSupportReasonRows(), "Motivos")
  } catch {
    await sendWhatsAppMessage(phoneNumberId, accessToken, to, body)
  }
  // Bug encontrado 18/8/2026: este mensaje no se guardaba en el historial de
  // conversación (mismo patrón que el saludo de Sprint9A y la lista de sedes),
  // por lo que no aparecía en el visor de conversaciones del dashboard.
  await saveConversationMessage({ id: nanoid(), role: "assistant", content: body, timestamp: new Date().toISOString(), phoneNumber: to, configId })
  appendToHistory(to, { role: 'bot', text: body, timestamp: Date.now() }).catch(() => {})
}

/** Mensaje cuando el paciente pide atención humana FUERA del horario de atención. */
function buildHumanOffHoursMessage(escalationPhone: string | undefined, hoursLines: string[]): string {
  const phoneLine = escalationPhone
    ? fraseDerivacion('Para hablar con alguien del equipo, comunicate directamente con la clínica', escalationPhone)
    : `Para hablar con alguien del equipo, comunicate directamente con la clínica.`
  const hoursBlock = hoursLines.length
    ? `\n\nEstos son nuestros horarios de atención:\n\n${hoursLines.map((l) => `- ${l}.`).join("\n")}`
    : ""
  return (
    `Entiendo que deseás hablar con una persona de nuestro equipo, pero actualmente estamos fuera del horario de atención y no hay ninguna persona que pueda asistirte.\n\n` +
    `${phoneLine}${hoursBlock}\n\n` +
    `Podés contactarnos en esos horarios y te atenderemos. Si necesitás gestionar un turno mediante el asistente de inteligencia artificial, escribí la palabra "turno".`
  )
}

/**
 * Hoy la clínica no atiende: feriado, vacaciones, lo que haya cargado
 * (17/12/2026).
 *
 * ── Por qué no alcanza el mensaje de fuera de horario ──────────────────────
 *
 * Porque ése invita a volver dentro del horario, y hoy ese horario no existe.
 * El paciente que lee "atendemos de 9 a 18" un 25 de diciembre vuelve a las 10
 * y se encuentra con lo mismo: le dimos una instrucción que no funciona.
 *
 * Por eso lo primero que dice es HASTA CUÁNDO, que es lo único que le sirve
 * para decidir si espera o llama. El motivo va si la clínica lo cargó —es un
 * campo opcional del panel— y los horarios quedan abajo, como referencia de lo
 * que pasa cuando vuelva, no como una invitación a volver hoy.
 */
function buildDiaSinAtencionMessage(
  escalationPhone: string | undefined,
  excepcion: ExcepcionDeAtencion,
  hoursLines: string[],
): string {
  const periodo = periodoLegible(excepcion)
  // "No atendemos el 25 de diciembre" se lee raro cuando hoy ES el 25. Con un
  // rango, en cambio, decir el período entero es justo lo que el paciente
  // necesita para saber cuándo volver.
  const cuando =
    excepcion.desde === excepcion.hasta
      ? "Hoy no tenemos atención por este medio"
      : `No tenemos atención por este medio ${periodo}`
  const porque = excepcion.motivo ? ` (${excepcion.motivo})` : ""

  const phoneLine = escalationPhone
    ? fraseDerivacion("Para hablar con alguien del equipo, comunicate directamente con la clínica", escalationPhone)
    : "Para hablar con alguien del equipo, comunicate directamente con la clínica."

  const hoursBlock = hoursLines.length
    ? `\n\nCuando retomemos, nuestros horarios son:\n\n${hoursLines.map((l) => `- ${l}.`).join("\n")}`
    : ""

  return (
    `${cuando}${porque}.\n\n` +
    `${phoneLine}${hoursBlock}\n\n` +
    `Si necesitás gestionar un turno mediante el asistente de inteligencia artificial, escribí la palabra "turno".`
  )
}

/** Mensaje de fallback cuando no podemos derivar a un agente en este momento. */
function buildHumanUnavailableMessage(escalationPhone?: string, hoursStr?: string): string {
  const phoneLine = escalationPhone
    ? fraseDerivacion('Para hablar con alguien del equipo, comunicate directamente con la clínica', escalationPhone)
    : `Para hablar con alguien del equipo, comunicate directamente con la clínica.`
  const hoursLine = hoursStr ? `\n\nEl horario de atención es ${hoursStr}.` : ""
  return `Por ahora no puedo conectarte con una persona desde acá.\n\n${phoneLine}${hoursLine}\n\nSi necesitás gestionar un turno, escribime y te ayudo.`
}

/**
 * ¿Corresponde ofrecer atención humana en este momento, y si no, por qué?
 *
 * ── Por qué devuelve un motivo y no un booleano (13/10/2026) ───────────────
 *
 * Devolvía `boolean` y no logueaba nada. Cuando una clínica con la atención
 * humana activada igual derivaba al teléfono, desde los logs era imposible
 * saber si el "no" venía del flag o del horario: había que ir a mirar Redis.
 *
 * El caso que lo destapó: Iglicki Oftalmologia, 13/10 a las 12:27 UTC — que son
 * las 09:27 en Argentina. Con una grilla que arranca a las 10:00 el bot estaba
 * haciendo lo correcto, pero no había forma de demostrarlo sin reconstruir la
 * cadena entera a mano.
 *
 * El motivo además decide QUÉ se le dice al paciente: "no atendemos consultas
 * por acá" y "estamos fuera de horario, volvé de 10 a 18" son mensajes
 * distintos, y hasta ahora los dos salían iguales.
 */
type DisponibilidadHumana =
  | { disponible: true }
  /** La clínica no tiene la atención humana habilitada. */
  | { disponible: false; motivo: "deshabilitado" }
  /** Está habilitada, pero ahora no hay nadie. Se devuelven los horarios. */
  | { disponible: false; motivo: "fuera_de_horario"; horarios: DaySchedule[] }
  /**
   * Hoy la clínica no atiende (feriado, vacaciones). Distinto de
   * "fuera_de_horario": ahí sirve decir a qué hora volver, acá no (17/12/2026).
   */
  | {
      disponible: false
      motivo: "dia_sin_atencion"
      excepcion: ExcepcionDeAtencion
      horarios: DaySchedule[]
    }

async function disponibilidadHumana(config: any): Promise<DisponibilidadHumana> {
  const flags = await getEffectiveFeatureFlags(config.id)
  if (!flags.humanSupport) {
    console.info(`[HUMANO] ${config.id}: no se ofrece — humanSupport está en false`)
    return { disponible: false, motivo: "deshabilitado" }
  }

  const timezone = config.timezone || "America/Argentina/Buenos_Aires"

  // Una grilla vacía NO cierra la atención: sin restricciones configuradas el
  // veredicto es disponible, y así tiene que ser — interpretar "no configuró
  // horarios" como "no atiende nunca" apagaría la función para toda clínica que
  // encendió el switch y no tocó la grilla. Los días cargados como sin atención
  // sí cierran, con grilla o sin ella: ver `evaluarAtencionHumana`.
  const veredicto = await evaluarAtencionHumanaDeLaClinica(config.id, timezone)

  if (!veredicto.disponible && veredicto.motivo === "dia_sin_atencion") {
    console.info(
      `[HUMANO] ${config.id}: no se ofrece — día sin atención ` +
        `(${veredicto.excepcion.desde} a ${veredicto.excepcion.hasta}` +
        `${veredicto.excepcion.motivo ? `, "${veredicto.excepcion.motivo}"` : ""}, tz ${timezone})`,
    )
    return {
      disponible: false,
      motivo: "dia_sin_atencion",
      excepcion: veredicto.excepcion,
      horarios: veredicto.horarios,
    }
  }

  if (!veredicto.disponible) {
    console.info(
      `[HUMANO] ${config.id}: no se ofrece — fuera del horario de atención ` +
        `(${veredicto.horarios.length} día(s) configurado(s), tz ${timezone})`,
    )
    return { disponible: false, motivo: "fuera_de_horario", horarios: veredicto.horarios }
  }

  return { disponible: true }
}

/**
 * El si/no, para los llamadores que no necesitan el motivo.
 *
 * Se mantiene como envoltorio en vez de duplicar la consulta: el motivo lo
 * necesita sólo `offerHumanOrSendPhone`, que es el que elige el mensaje.
 */
async function shouldOfferHuman(config: any): Promise<boolean> {
  return (await disponibilidadHumana(config)).disponible
}

/**
 * Envía la oferta de atención humana (etapa 1: "1/2") y guarda el estado pendiente.
 * La respuesta "1"/"2" la intercepta el guard getPendingHumanSupportOffer en handleMessage
 * (antes del dispatcher): "1" → menú de motivos → sesión; "2" → declineMessage (o el default).
 */
async function sendHumanOffer(
  ctx: DirectResponseContext,
  config: any,
  offerMessage: string,
  declineMessage?: string,
  buttons?: Array<{ id: string; title: string }>,
): Promise<void> {
  const { threadId } = await getThreadForUser(ctx.userPhoneNumber, config.id).catch(() => ({ threadId: "" }))
  await setPendingHumanSupportOffer(config.id, ctx.userPhoneNumber, {
    configId: config.id,
    tenantId: config.cliente_id || "unknown",
    threadId: threadId || "",
    assistantId: config.whatsappAssistantId || "",
    displayName: config.displayName,
    reason: "El paciente solicitó hablar con una persona",
    priority: "medium",
    summary: "El paciente pidió atención humana desde el chat.",
    phoneNumberId: ctx.phoneNumberId,
    accessToken: ctx.accessToken,
    stage: "offer",
    declineMessage,
  })
  await sendDirectResponse(ctx, offerMessage, "human-offer", buttons)
}

/** Botón de respuesta rápida para la oferta de atención humana (una sola opción). */
const HUMAN_OFFER_BUTTONS: Array<{ id: string; title: string }> = [
  { id: "1", title: "Atención humana" },
]

/**
 * Gate para las derivaciones al teléfono: si la clínica ofrece atención humana y estamos
 * en horario, ofrece primero hablar con una persona (un solo botón: "1. Requiero atención
 * humana"; el teléfono ya se menciona en el cuerpo del mensaje como alternativa). Si el
 * paciente no elige "1" (ni presiona el botón), se envía el mensaje original con el
 * teléfono como respuesta por defecto (declineMessage).
 *
 * Si NO se puede ofrecer, el mensaje depende del motivo (13/10/2026):
 *
 *  - fuera de horario → se dice eso, con los horarios reales de la clínica.
 *  - atención humana deshabilitada → `phoneMessage`, como veníamos haciendo.
 */
async function offerHumanOrSendPhone(
  ctx: DirectResponseContext,
  config: any,
  phoneMessage: string,
  phase = "derive-phone",
): Promise<void> {
  const disponibilidad = await disponibilidadHumana(config)

  // ── Fuera de horario NO es "no atendemos consultas" (13/10/2026) ─────────
  //
  // Antes los dos casos caían al mismo `phoneMessage`. El paciente que
  // escribía a las 09:27 recibía "este canal es exclusivo para la gestión de
  // turnos médicos", cuando la clínica SÍ atiende consultas — dos horas más
  // tarde. Es el peor tipo de respuesta: cierra una puerta que está abierta.
  //
  // `handleDeriveToHuman` ya distinguía los dos casos cuando el paciente pedía
  // un humano explícitamente. Acá faltaba, y es el camino por el que pasa la
  // opción "otra consulta" del menú, que es mucho más transitado.
  // Hoy no se atiende: el mensaje dice hasta cuándo, no a qué hora volver.
  if (!disponibilidad.disponible && disponibilidad.motivo === "dia_sin_atencion") {
    await sendDirectResponse(
      ctx,
      buildDiaSinAtencionMessage(
        telefonoParaMensajes(config, { ultimaSalida: true }),
        disponibilidad.excepcion,
        formatSupportHoursLines(disponibilidad.horarios),
      ),
      `${phase}-dia-sin-atencion`,
    )
    return
  }

  if (!disponibilidad.disponible && disponibilidad.motivo === "fuera_de_horario") {
    await sendDirectResponse(
      ctx,
      buildHumanOffHoursMessage(
        // `ultimaSalida`: fuera de horario no hay a quién derivar, así que el
        // teléfono va aunque el cliente lo tenga apagado. Ver
        // `telefonoParaMensajes`.
        telefonoParaMensajes(config, { ultimaSalida: true }),
        formatSupportHoursLines(disponibilidad.horarios),
      ),
      `${phase}-fuera-de-horario`,
    )
    return
  }

  if (disponibilidad.disponible) {
    const clinicName = config.displayName || "la clínica"
    const escalationPhone = telefonoParaMensajes(config)
    const intro = `Actualmente estás hablando con Iris, un asistente virtual de inteligencia artificial que solo está preparado para la gestión de turnos con profesionales.\n\n`
    const cierre =
      `Por favor respondé presionando 1 o el botón aquí debajo si deseas hablar con el personal de ${clinicName}:\n\n` +
      `1. Requiero atención humana.`

    /**
     * La oferta tiene tres formas según el contacto del cliente.
     *
     * Las dos primeras ya existían: con datos de varias líneas no se puede
     * meter todo en el medio de la oración —se corta la frase y el bloque va
     * aparte— y con una sola línea el teléfono va embebido.
     *
     * La tercera es nueva (14/10/2026): sin teléfono, la frase termina en "por
     * este mismo canal" y no se menciona ningún número. Es el pedido de
     * Nicolás: que el mensaje derive a la atención humana y nada más.
     *
     * Antes esta rama no existía y el ternario de abajo armaba "o puedes
     * contactarnos al la clínica" — el fallback estaba escrito como
     * sustantivo y la oración ya traía el "al". Lo veía cualquier cliente con
     * el campo sin cargar.
     */
    const derivacion = `Para otro tipo de consultas puedo derivarte a la atención humana de ${clinicName} y te atenderán en breve por este mismo canal`

    const cuerpo = !escalationPhone
      ? `${derivacion}.\n\n`
      : esContactoMultilinea(escalationPhone)
        ? `${derivacion}.\n\n${fraseDerivacion('También podés contactarnos', escalationPhone)}\n\n`
        : `${derivacion} o puedes contactarnos al *${escalationPhone}*.\n\n`

    const offerMessage = intro + cuerpo + cierre
    await sendHumanOffer(ctx, config, offerMessage, phoneMessage, HUMAN_OFFER_BUTTONS)
    return
  }
  await sendDirectResponse(ctx, phoneMessage, phase)
}

/**
 * Deriva la conversación a atención humana (acción derive_to_human del dispatcher:
 * el paciente pidió EXPLÍCITAMENTE hablar con una persona).
 *
 * Comportamiento (definido por producto):
 * - Si humanSupport está deshabilitado o estamos fuera de horario → derivar al teléfono.
 * - Si hay soporte disponible y en horario → OFRECER al paciente (1/2); "2" acá vuelve al asistente.
 *
 * Devuelve true: siempre responde (la derivación es una acción terminal del turno).
 */
async function handleDeriveToHuman(
  userPhoneNumber: string,
  userMessage: string,
  config: any,
  value: any,
  motivo?: string,
): Promise<boolean> {
  const logger = createConversationLogger(userPhoneNumber, config.id, "derive-to-human")
  const ctxDirect: DirectResponseContext = {
    phoneNumberId: value.metadata.phone_number_id,
    accessToken: config.accessToken,
    userPhoneNumber,
    configId: config.id,
    clienteId: config.cliente_id,
  }

  try {
    const flags = await getEffectiveFeatureFlags(config.id)
    // `ultimaSalida`: este local sólo alimenta los dos mensajes de "no hay
    // humano" —deshabilitado y fuera de horario—, donde el teléfono es el
    // único camino que le queda al paciente. Ver `telefonoParaMensajes`.
    const escalationPhone = telefonoParaMensajes(config, { ultimaSalida: true })

    // Fallback 1: soporte humano deshabilitado para esta clínica → derivar al teléfono.
    if (!flags.humanSupport) {
      logger.info("humanSupport deshabilitado → fallback a teléfono")
      await sendDirectResponse(ctxDirect, buildHumanUnavailableMessage(escalationPhone), "derive-human-disabled")
      return true
    }

    // Fallback 2: hoy no se atiende, o estamos fuera del horario → teléfono.
    const timezone = config.timezone || "America/Argentina/Buenos_Aires"
    const veredicto = await evaluarAtencionHumanaDeLaClinica(config.id, timezone)
    const hoursLines = formatSupportHoursLines(veredicto.horarios)

    if (!veredicto.disponible && veredicto.motivo === "dia_sin_atencion") {
      logger.info("Día sin atención → fallback a teléfono", { excepcion: veredicto.excepcion })
      await sendDirectResponse(
        ctxDirect,
        buildDiaSinAtencionMessage(escalationPhone, veredicto.excepcion, hoursLines),
        "derive-human-dia-sin-atencion",
      )
      return true
    }

    if (!veredicto.disponible) {
      logger.info("Fuera de horario de atención → fallback a teléfono", { hoursLines })
      await sendDirectResponse(ctxDirect, buildHumanOffHoursMessage(escalationPhone, hoursLines), "derive-human-offhours")
      return true
    }

    // Soporte disponible y en horario → ofrecer al paciente. Acá el "2" vuelve al asistente
    // (declineMessage undefined → mensaje por defecto).
    const clinicName = config.displayName || "la clínica"
    const offerMessage =
      `Entiendo, querés hablar con una persona del equipo de ${clinicName}. ¿Te conecto?\n\n` +
      `1. Sí, quiero atención humana\n` +
      `2. No, sigo con el asistente`
    const directButtons = [
      { id: "1", title: "Sí, atención humana" },
      { id: "2", title: "No, sigo con Iris" },
    ]
    await sendHumanOffer(ctxDirect, config, offerMessage, undefined, directButtons)
    logger.info("Oferta de atención humana enviada al paciente")
    return true
  } catch (error) {
    logger.error("Error derivando a atención humana — fallback a teléfono", error as Error)
    await sendDirectResponse(
      ctxDirect,
      buildHumanUnavailableMessage(telefonoParaMensajes(config, { ultimaSalida: true })),
      "derive-human-error",
    ).catch(() => {})
    return true
  }
}

/**
 * Mensaje para cuando el paciente intenta confirmar/cancelar asistencia fuera de la
 * ventana de recordatorio (dispatcherAppCtx null = todavía no se le mandó el template
 * de recordatorio 24-48hs antes del turno). Es comportamiento esperado del negocio —
 * antes esto no respondía nada y el flujo caía en "Perdón, no te entendí" repetido.
 */
function buildConfirmNotYetMessage(): string {
  return (
    "Tu turno ya está agendado, todavía no hace falta que confirmes.\n\n" +
    "Antes de la fecha te vamos a mandar un recordatorio para que confirmes o canceles tu " +
    "asistencia.\n\n" +
    "Si necesitás algo más mientras tanto, decime."
  )
}

/**
 * ¿Este mensaje del dispatcher se calla? (29/9/2026)
 *
 * Los cierres conversacionales —"gracias a vos", "que tengas buen día"— no
 * llevan información y se pagan igual que un turno. En los clientes del portal
 * no se envían: el paciente tiene el enlace y los botones a la vista, así que
 * el silencio no lo deja sin camino.
 *
 * Quién decide QUÉ es un cierre es el dispatcher, no esta función: viene
 * marcado en la acción. Ver `cierreConversacional` en tool-executor.ts.
 *
 * Está acá y no dentro de `sendDirectResponse` porque la marca viaja en la
 * acción y no en el texto, y meterla al embudo obligaría a pasarla por todas
 * las ramas que no la tienen.
 */
function seCallaElCierre(
  action: { cierreConversacional?: boolean },
  config: any,
  userPhoneNumber: string,
  mensaje: string,
): boolean {
  if (!action.cierreConversacional || !usaSilencio(config)) return false

  registrarSilencio({
    configId: config.id,
    phoneNumber: userPhoneNumber,
    motivo: "cierre_conversacional",
    texto: mensaje,
  })
  return true
}

async function runPrimaryDispatcherNoFlow(
  userPhoneNumber: string,
  userMessage: string,
  config: any,
  value: any,
): Promise<boolean> {
  const routerLogger = createConversationLogger(userPhoneNumber, config.id, "router-primary")
  try {
    let [dispatcherAppCtx, dispatcherHistory] = await Promise.all([
      getAppointmentContext(userPhoneNumber, config.id).catch(() => null),
      import('./conversation-state/conversation-history')
        .then((m) => m.getHistory(userPhoneNumber))
        .then((msgs: any[]) => msgs.map((m: any) => `${m.role === 'user' ? 'Paciente' : 'Bot'}: ${m.text}`).join('\n'))
        .catch(() => ''),
    ])

    // Caso Etcheverria (tel. 1140724398, 7/9/2026): paciente escribe en frío
    // preguntando por su cirugía de mañana. Sin contexto en Redis (nunca se le
    // mandó recordatorio, o venció), el dispatcher se quedaba con turnosCount:0
    // y respondía "cuando tengas tu turno agendado vas a poder elegir..." — una
    // mentira, porque el turno YA existe en el sistema del cliente. La misma
    // información está a un get_paciente por teléfono de distancia (el mismo
    // fallback que ya usa la cancelación cuando el contexto de Redis expiró,
    // incidente 2026-07-06) — acá simplemente nunca se llamaba.
    if (!dispatcherAppCtx && config.cliente_id) {
      dispatcherAppCtx = await rebuildAppointmentContextFromBackend(userPhoneNumber, config).catch(() => null)
    }
    // Las cirugías ya se completaron más arriba en el pipeline, antes de los
    // interceptores — ver "CIRUGÍAS: completar el contexto".

    const dispatcherCtx = await buildDispatcherContext(userPhoneNumber, config.id, dispatcherAppCtx, dispatcherHistory, config.cliente_id)
    const dispatcherResult = await runAIDispatcher(userPhoneNumber, config.id, userMessage, dispatcherCtx)
    if (!dispatcherResult.handled) return false

    const executorDeps: ExecutorDeps = {
      phoneNumber: userPhoneNumber,
      configId: config.id,
      clienteId: config.cliente_id,
      escalationPhone: telefonoParaMensajes(config),
    }
    const execResult = await executeDispatcherDecision(dispatcherResult, dispatcherCtx, executorDeps)
    routerLogger.info('[Router primario] Acción', { action: execResult.action.type, note: execResult.logNote })

    const ctxDirect: DirectResponseContext = {
      phoneNumberId: value.metadata.phone_number_id,
      accessToken: config.accessToken,
      userPhoneNumber,
      configId: config.id,
      clienteId: config.cliente_id,
    }
    const action = execResult.action

    if (action.type === 'send_and_return') {
      if (seCallaElCierre(action, config, userPhoneNumber, action.message)) return true
      await sendDirectResponse(ctxDirect, action.message, "router-primary")
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    if (action.type === 'end_conversation') {
      // Los flujos se cierran SIEMPRE: eso es estado nuestro, no un mensaje.
      // Lo único que el silencio evita es el envío de la despedida.
      await clearActiveFlows(userPhoneNumber, config)
      if (seCallaElCierre(action, config, userPhoneNumber, action.message)) return true
      await sendDirectResponse(ctxDirect, action.message, "router-end")
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    if (action.type === 'derive_to_human') {
      return await handleDeriveToHuman(userPhoneNumber, userMessage, config, value, action.motivo)
    }

    if (action.type === 'derive_external') {
      await offerHumanOrSendPhone(ctxDirect, config, action.message, "router-primary-derive")
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    if (action.type === 'init_familiar_flow') {
      if (await requestFamiliarDni(userPhoneNumber, config, ctxDirect)) return true
      // Sin detección activa → iniciar detección normal (menú); el paciente puede elegir "2".
    }

    if (action.type === 'init_patient_detection' || action.type === 'init_new_patient_flow' || action.type === 'init_familiar_flow') {
      // Guardar la preferencia de día/horario del primer mensaje para aplicarla
      // cuando lleguemos a mostrar los turnos (ver shared/initial-preference.ts).
      if (action.type === 'init_new_patient_flow' && action.slots?.preferenciaHoraria) {
        await saveInitialTurnoPreference(userPhoneNumber, action.slots.preferenciaHoraria)
      }
      // Se pasa el mensaje del paciente como `firstMessage`: permite resolver
      // la desambiguación cuando el DNI ya venía en ese primer mensaje, sin
      // volver a pedírselo (ver patient-flow-integration.ts, caso Luis 28/8/2026).
      const detResult = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, userMessage, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)
      // Antes devolvía `true` (mensaje "manejado") incondicionalmente, aunque
      // detResult.handled fuera false (flag directPatientDetection OFF) — el
      // caller cortaba con `if (handled) return` sin haber enviado nada al
      // paciente. Ahora solo se marca como manejado si realmente se envió/
      // resolvió algo; si no, el caller sigue al pipeline normal de OpenAI.
      if (detResult?.handled) {
        if (detResult.message) {
          // Enviar con los botones del menú (1/2/3) si el resultado los trae.
          await sendDirectResponse(ctxDirect, detResult.message, "router-primary-menu", (detResult as any).buttons)
        }
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return true
      }
      return false
    }

    if (action.type === 'init_existing_patient_flow') {
      const patient = dispatcherCtx.patient
      // Preferencia de día/horario del primer mensaje → se aplica al mostrar
      // la lista de turnos (ver shared/initial-preference.ts).
      await saveInitialTurnoPreference(userPhoneNumber, action.slots?.preferenciaHoraria)
      const initialMsg = action.slots?.profesional
        ? `Necesito turno con ${action.slots.profesional}`
        : action.slots?.especialidad
          ? `Necesito turno de ${action.slots.especialidad}`
          : undefined
      const existingResult = await initializeExistingPatientFlow(
        userPhoneNumber, '', patient.name ?? '', patient.dni ?? '', undefined, config.cliente_id, undefined, telefonoParaMensajes(config), initialMsg, 'whatsapp', config.permitirNuevoTurno
      )
      if (existingResult?.handled && existingResult.message) {
        await sendExistingPatientResult(ctxDirect, existingResult, "router-primary-existing")
      }
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    // 10/9/2026 (tel. 1169503625): estas ramas contestan sin pasar por el
    // executor, así que se salteaban el saludo. Un paciente escribió "Confirmo
    // asistencia pos cirugía ojo izquierdo..." como primer mensaje del día y
    // recibió la respuesta a secas. Si es lo primero que el bot dice en la
    // conversación, corresponde saludar — conSaludoSiCorresponde no hace nada
    // si ya hubo respuestas antes o si el mensaje ya arranca saludando.
    // Sólo tiene cirugía agendada (10/9/2026, caso María Gladys Noguera, tel.
    // 1169503625). Confirmar o cancelar NO aplica: los turnos quirúrgicos se
    // gestionan con la clínica. Antes se le respondía "tu turno ya está
    // agendado, todavía no hace falta que confirmes" — afirmando un turno médico
    // inexistente e ignorando la cirugía que sí tenía, al día siguiente.
    const soloTieneCirugias =
      (dispatcherCtx.turnos?.length ?? 0) === 0 && (dispatcherCtx.turnosQx?.length ?? 0) > 0

    if (
      soloTieneCirugias &&
      (action.type === 'trigger_confirm_appointment' ||
        action.type === 'trigger_cancel_menu' ||
        action.type === 'trigger_cancel_and_rebook')
    ) {
      const { buildTurnosQuirurgicosInfo } = await import('./conversation-state/patient-detection/patient-templates')
      const infoQx = buildTurnosQuirurgicosInfo(dispatcherAppCtx?.turnos_qx || [])
      routerLogger.info('[Router primario] Sólo cirugías agendadas — se informa y se deriva a la clínica', {
        accion: action.type,
        cirugias: dispatcherCtx.turnosQx.length,
      })
      await sendDirectResponse(ctxDirect, conSaludoSiCorresponde(infoQx.trim(), dispatcherCtx, executorDeps), "router-primary-solo-cirugia")
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    if (action.type === 'trigger_confirm_appointment') {
      if (dispatcherAppCtx && (dispatcherAppCtx.turnos?.length ?? 0) > 0) {
        const confirmMsg = buildConfirmationMessage(dispatcherAppCtx, 0)
        await sendDirectResponse(ctxDirect, conSaludoSiCorresponde(confirmMsg, dispatcherCtx, executorDeps), "router-primary-confirm")
      } else {
        // Fuera de la ventana de recordatorio (24-48hs antes del turno) — no confirmamos
        // todavía, pero le explicamos por qué en vez de dejarlo sin respuesta.
        await sendDirectResponse(ctxDirect, conSaludoSiCorresponde(buildConfirmNotYetMessage(), dispatcherCtx, executorDeps), "router-primary-confirm-not-yet")
      }
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    if (action.type === 'trigger_cancel_menu' || action.type === 'trigger_cancel_and_rebook') {
      const postAction = action.type === 'trigger_cancel_and_rebook' ? 'reschedule' : undefined
      if (await startCancelDoubleConfirm(userPhoneNumber, config, ctxDirect, postAction)) return true
      await sendDirectResponse(
        ctxDirect,
        conSaludoSiCorresponde('No encontré un turno activo para cancelar. Si necesitás ayuda, escribime.', dispatcherCtx, executorDeps),
        "router-cancel-no-turno",
      )
      await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      return true
    }

    // continue_active_flow / passthrough / desconocido → ceder al pipeline normal
    return false
  } catch (error) {
    routerLogger.error('[Router primario] Error — cediendo al pipeline normal', error as Error)
    return false
  }
}

// Refactor Paso 4 (18/8/2026): vocabulario de pregunta típico en WhatsApp informal
// SIN "?" tipeado (ej. "cuando puedo", "que dia hay", "atienden los sabados"). Antes,
// un token corto de 1-2 palabras que empezara con una de estas se trataba igual como
// "input obvio" (dato del paso) y se mandaba directo al handler, que lo rechazaba
// como dato inválido en vez de dejar que el router lo reconozca como una consulta
// intercalada real. No es una reescritura de la heurística — es una excepción
// puntual a la regla de "token corto = dato", calibrable si aparecen más casos.
const QUESTION_WORDS = new Set([
  'que', 'cual', 'cuales', 'como', 'cuando', 'donde', 'porque',
  'cuanto', 'cuanta', 'cuantos', 'cuantas', 'quien', 'quienes',
  'puedo', 'puede', 'podes', 'pueden', 'hay', 'tienen', 'tenes',
  'atienden', 'trabajan', 'aceptan', 'cubre', 'cubren', 'cuesta',
  'vale', 'hace', 'hacen', 'es', 'sera', 'sirve',
])

function normalizeWordForQuestionCheck(word: string): string {
  // Rango Unicode U+0300 a U+036F: marcas diacriticas combinantes (tildes, etc.)
  // que quedan sueltas tras normalize('NFD') (ej: la a con tilde se separa en la
  // letra base mas el combining mark, y esta linea descarta ese combining mark).
  const combiningMarksStart = 0x0300
  const combiningMarksEnd = 0x036f
  const normalized = word.toLowerCase().normalize('NFD')
  let result = ''
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i)
    if (code < combiningMarksStart || code > combiningMarksEnd) {
      result += normalized[i]
    }
  }
  return result
}

/**
 * Heurística barata: ¿el mensaje es un input OBVIO de un paso (número, DNI, email,
 * "0", o un token corto tipo nombre/apellido/obra social)?
 *
 * Se usa SOLO como optimización de costo: si es un input obvio, lo maneja el handler
 * del paso sin consultar al router. Para CUALQUIER otro texto (frases, preguntas), el
 * router decide (input válido vs consulta intercalada) — así el comportamiento es
 * uniforme en todos los pasos y una pregunta nunca se rechaza como si fuera un dato.
 */
function isObviousStepInput(message: string): boolean {
  const t = message.trim()
  if (t === '' ) return true
  if (t === '0') return true                       // volver
  if (/^\d+$/.test(t)) return true                 // número (selección)
  if (t.replace(/\D/g, '').length >= 7 && t.replace(/\D/g, '').length <= 9 && !/[a-záéíóúñ?]/i.test(t)) return true // DNI
  if (/^\S+@\S+\.\S+$/.test(t)) return true         // email

  // DNI acompañado del nombre — "9390322 rosa mattos", "dni 30111222 Juan Perez".
  //
  // 7/9/2026 (caso Rosa Mattos, tel. 1162028924): la regla de arriba exige que NO
  // haya letras, así que la forma más natural de contestar "indicame tu DNI" —
  // mandar el documento junto con el nombre — no se reconocía como input de paso.
  // El mensaje se iba al router de intercaladas, que lo interpretó como un pedido
  // de menú, descartó el dato y volvió al principio.
  //
  // Se exige UN solo documento y un mensaje corto: así "mi dni es 9390322 pero
  // necesito cancelar el turno" no cae acá, sino en el router, que es quien debe
  // resolver un mensaje con dos intenciones.
  if (!t.includes('?')) {
    const documentos = t.match(/\b\d{7,8}\b/g) || []
    if (documentos.length === 1 && t.split(/\s+/).length <= 5) return true
  }
  // Token corto sin signos de pregunta: probable nombre / apellido / obra social / "particular".
  const words = t.split(/\s+/)
  if (words.length <= 2 && t.length <= 25 && !t.includes('?') && /[a-záéíóúñ]/i.test(t)) {
    const firstWord = normalizeWordForQuestionCheck(words[0])
    if (!QUESTION_WORDS.has(firstWord)) return true
    // Empieza con vocabulario de pregunta sin "?" — no lo tratamos como obvio,
    // cede al router/dispatcher para que decida si es una consulta intercalada.
  }
  return false
}

/**
 * Router de intención — Incremento 2: pregunta intercalada DENTRO de un flujo activo.
 *
 * Cuando el paciente está en medio de un flujo y hace una consulta ("trabajan con PAMI?"),
 * el router la responde de forma CONTROLADA (derivar/consulta/empática) y vuelve a mostrar
 * el paso pendiente (memoria del proceso), en vez de que el asistente libre conteste y se
 * pierda el hilo.
 *
 * Devuelve true si respondió la consulta (el caller retorna); false para ceder al pipeline
 * normal (respuestas de paso al handler del flujo; cambios de intención al dispatcher tardío).
 */
async function runInterjectionInActiveFlow(
  userPhoneNumber: string,
  userMessage: string,
  config: any,
  value: any,
  isPatientDetectionFlow: boolean = false,
): Promise<boolean> {
  const routerLogger = createConversationLogger(userPhoneNumber, config.id, "router-interjection")
  try {
    const historyModule = await import('./conversation-state/conversation-history')
    const historyMsgs = await historyModule.getHistory(userPhoneNumber).catch(() => [] as any[])
    const dispatcherHistory = historyMsgs.map((m: any) => `${m.role === 'user' ? 'Paciente' : 'Bot'}: ${m.text}`).join('\n')
    const dispatcherAppCtx = await getAppointmentContext(userPhoneNumber, config.id).catch(() => null)

    const dispatcherCtx = await buildDispatcherContext(userPhoneNumber, config.id, dispatcherAppCtx, dispatcherHistory, config.cliente_id)
    const dispatcherResult = await runAIDispatcher(userPhoneNumber, config.id, userMessage, dispatcherCtx)
    if (!dispatcherResult.handled) return false

    const executorDeps: ExecutorDeps = {
      phoneNumber: userPhoneNumber,
      configId: config.id,
      clienteId: config.cliente_id,
      escalationPhone: telefonoParaMensajes(config),
    }
    const execResult = await executeDispatcherDecision(dispatcherResult, dispatcherCtx, executorDeps)
    const action = execResult.action

    // Finalizar / abandonar → cerrar el flujo y despedir (no re-preguntar el paso).
    if (action.type === 'end_conversation') {
      await clearActiveFlows(userPhoneNumber, config)
      const ctxEnd: DirectResponseContext = {
        phoneNumberId: value.metadata.phone_number_id,
        accessToken: config.accessToken,
        userPhoneNumber,
        configId: config.id,
        clienteId: config.cliente_id,
      }
      if (!seCallaElCierre(action, config, userPhoneNumber, action.message)) {
        await sendDirectResponse(ctxEnd, action.message, "router-end")
      }
      routerLogger.info('[Router intercalada] Finalizar conversación → flujo cerrado')
      return true
    }

    // Pedido explícito de atención humana → cortar el flujo activo y derivar.
    if (action.type === 'derive_to_human') {
      await clearActiveFlows(userPhoneNumber, config)
      routerLogger.info('[Router intercalada] Derivar a atención humana → flujo cerrado')
      return await handleDeriveToHuman(userPhoneNumber, userMessage, config, value, action.motivo)
    }

    // Reserva para un familiar → activar modo familiar (pedir DNI del familiar), sin ceder.
    if (action.type === 'init_familiar_flow') {
      const ctxFam: DirectResponseContext = {
        phoneNumberId: value.metadata.phone_number_id,
        accessToken: config.accessToken,
        userPhoneNumber,
        configId: config.id,
        clienteId: config.cliente_id,
      }
      if (await requestFamiliarDni(userPhoneNumber, config, ctxFam)) {
        routerLogger.info('[Router intercalada] Reserva para familiar → pidiendo DNI del familiar')
        return true
      }
      return false
    }

    // Intento de confirmar/cancelar asistencia en medio de otro flujo activo (ej: viendo
    // el menú de acciones del turno) y todavía sin ventana de recordatorio abierta.
    // Antes esto se cedía al pipeline, pero el handler del paso activo no sabe
    // interpretar "confirmo mi presencia" (solo entiende 1/2/3) y terminaba en
    // "Perdón, no te entendí" en loop. Lo resolvemos acá directamente.
    if (action.type === 'trigger_confirm_appointment' && !dispatcherAppCtx) {
      const ctxNotYet: DirectResponseContext = {
        phoneNumberId: value.metadata.phone_number_id,
        accessToken: config.accessToken,
        userPhoneNumber,
        configId: config.id,
        clienteId: config.cliente_id,
      }
      await sendDirectResponse(ctxNotYet, buildConfirmNotYetMessage(), "router-interjection-confirm-not-yet")
      routerLogger.info('[Router intercalada] Confirmación fuera de ventana de recordatorio — respondida directamente')
      return true
    }

    // Respuesta válida al paso, o cambio de intención REAL → ceder al pipeline
    // (el handler del paso o el dispatcher tardío lo procesan).
    if (
      action.type === 'continue_active_flow' ||
      action.type === 'init_new_patient_flow' ||
      action.type === 'init_existing_patient_flow' ||
      action.type === 'trigger_confirm_appointment' ||
      action.type === 'trigger_cancel_menu' ||
      action.type === 'trigger_cancel_and_rebook'
    ) {
      routerLogger.info('[Router intercalada] Cede al pipeline', { action: action.type })
      return false
    }

    // El paciente pidió algo fuera de alcance (derivar_consulta_externa) en medio de
    // un flujo activo. Antes esto se resolvía SIEMPRE dando el teléfono de la clínica
    // nomás, sin ofrecer atención humana (diseño explícito: "sería disruptivo" — ver
    // comentario más abajo). Pedido de Nicolás (9/7/2026): ofrecer también atención
    // humana acá cuando la clínica la tenga activa, con el mismo criterio que ya se
    // usa fuera de un flujo activo (offerHumanOrSendPhone/shouldOfferHuman — solo
    // depende del flag humanSupport de la clínica y el horario). Se trata como
    // respuesta TERMINAL del turno (no se combina con "retomar el paso"): la oferta
    // 1/2 necesita la respuesta inmediata del paciente en el próximo mensaje.
    if (action.type === 'derive_external' && (await shouldOfferHuman(config))) {
      const ctxOffer: DirectResponseContext = {
        phoneNumberId: value.metadata.phone_number_id,
        accessToken: config.accessToken,
        userPhoneNumber,
        configId: config.id,
        clienteId: config.cliente_id,
      }
      await offerHumanOrSendPhone(ctxOffer, config, action.message, "router-interjection-derive-human-offer")
      routerLogger.info('[Router intercalada] Consulta fuera de alcance — oferta de atención humana')
      return true
    }

    // El flujo de detección de paciente (patient_detection) es determinístico y
    // NO usa el marcador "Para continuar con tu turno:" para su paso actual — ese
    // marcador pertenece a los flujos legacy de reserva paso a paso. Si acá
    // scrapeábamos el historial igual (rama de abajo), podíamos resucitar un
    // mensaje viejo y ya completado (ej: el menú de "tipo de turno" de una
    // reserva anterior) como si fuera el paso pendiente actual. Para este flujo
    // resumimos con su propio menú vigente (respeta ventana de recordatorio) en
    // vez de tocar el historial. Caso Liliana, tel. 1155891028, 9/7/2026: ver
    // PLAN-DE-TRABAJO.md.
    if (isPatientDetectionFlow) {
      // ── Guard: no pisar una pregunta pendiente con el menú ──────────────────
      //
      // 7/9/2026 (caso Rosa Mattos, tel. 1162028924). Si el flujo está esperando
      // un dato concreto que acabamos de pedir (el DNI para desambiguar entre
      // varios pacientes, el DNI de un familiar), volver a mostrar el menú
      // DESCARTA la respuesta del paciente y además resetea la fase — que es
      // exactamente lo que pasó: mandó "9390322 rosa mattos" y terminó agendando
      // un turno sin nombre ni documento.
      //
      // Cuando el dispatcher no trae una respuesta concreta que dar (o sea, no es
      // una consulta intercalada de verdad), se cede al handler del flujo, que
      // sabe interpretar el dato que se pidió.
      const traeRespuestaParaElPaciente =
        action.type === 'send_and_return' || action.type === 'derive_external'

      if (!traeRespuestaParaElPaciente) {
        const FASES_ESPERANDO_DATO = new Set([
          'awaiting_dni_for_disambiguation',
          'awaiting_familiar_dni',
          'awaiting_initial_response',
        ])
        const estadoDet = await getPatientDetectionState(userPhoneNumber).catch(() => null)
        if (estadoDet?.phase && FASES_ESPERANDO_DATO.has(estadoDet.phase)) {
          routerLogger.info(
            '[Router intercalada] El flujo espera un dato puntual — se cede al handler en vez de re-mostrar el menú',
            { fase: estadoDet.phase },
          )
          return false
        }
      }

      const answerDet = traeRespuestaParaElPaciente
        ? (action as any).message.replace(/\n*Si necesit[aá]s gestionar un turno,?\s*escribime y te ayudo\.?\s*$/i, '').trimEnd()
        : ''
      // Retomar con el menú corto "¿En qué más puedo ayudarte?" (returnPatientToMenu),
      // NO con el saludo completo de initializePatientDetection ("bienvenido de
      // nuevo... soy Iris..."): ese saludo es para el primer contacto — repetirlo
      // cada vez que se responde una pregunta intercalada duplicaba el mensaje de
      // bienvenida y el listado de turnos al final de la respuesta. Fallback a
      // initializePatientDetection solo si el estado ya expiró. Caso Juan, tel.
      // 1167225248, 9/7/2026: ver PLAN-DE-TRABAJO.md.
      let menuMsg = await returnPatientToMenu(userPhoneNumber)
      let menuButtons: Array<{ id: string; title: string }> | undefined
      if (!menuMsg) {
        const det = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)
        menuMsg = det?.handled && det.message ? det.message : null
        menuButtons = (det as any)?.buttons
      }
      const combined = answerDet && menuMsg
        ? `${answerDet}\n\n${menuMsg}`
        : (answerDet || menuMsg || 'Perdón, no te entendí. ¿Podés repetirlo?')
      const ctxDet: DirectResponseContext = {
        phoneNumberId: value.metadata.phone_number_id,
        accessToken: config.accessToken,
        userPhoneNumber,
        configId: config.id,
        clienteId: config.cliente_id,
      }
      await sendDirectResponse(ctxDet, combined, "router-interjection-patient-detection-resume", menuButtons)
      routerLogger.info('[Router intercalada] Consulta respondida + menú de detección retomado')
      return true
    }

    // A partir de acá NO cedemos al handler del paso (rechazaría el texto libre como dato).
    // - send_and_return → respuesta controlada (consulta/derivación/empática).
    // - init_patient_detection u otro (el dispatcher no pudo clasificar) → "no entendí".
    // En ambos casos respondemos y RE-MOSTRAMOS el paso, para no romper el flujo.
    // Refactor Paso 3 (18/8/2026): antes esto buscaba un marcador de texto fijo
    // ("Para continuar con tu turno:") dentro del último mensaje del historial para
    // aislar "solo la parte del paso" — pero ningún handler produce ese marcador, así
    // que en la práctica siempre se usaba el último mensaje del bot completo, sin
    // recortar, y de paso se arriesgaba a traer un mensaje que no fuera el del paso
    // (ej. otro texto suelto guardado en el historial). Ahora se lee el prompt del
    // paso guardado explícitamente al enviarlo (sendDirectResponse/
    // sendExistingPatientResult), exacto y sin depender del historial.
    const TRANSITION = 'Para continuar con tu turno:'
    const stepPrompt = await getStepPrompt(userPhoneNumber, config.id)

    // El dispatcher pidió el MENÚ PRINCIPAL y no hay ningún paso pendiente que
    // retomar → mostrar el menú. Sin esto se caía al bloque de abajo, que asume
    // "el dispatcher no pudo clasificar" y responde "Perdón, no entendí tu
    // mensaje." — pero mostrar_menu_principal es una decisión válida, no una
    // falla de clasificación.
    //
    // 31/8/2026 — caso real: a un paciente que acababa de recibir el template
    // "confirmar_turno_solicitado" y respondió "Hola buenos días muchas gracias"
    // se le contestó "Perdón, no entendí tu mensaje.". Como el contexto del turno
    // recién guardado hace que el mensaje entre por esta función (consulta
    // intercalada) pero no había flujo activo ni paso guardado, quedaban answer
    // vacío y stepPrompt vacío, y el fallback textual era lo único que salía.
    const hayPasoPendiente = typeof stepPrompt === 'string' && !!stepPrompt.trim()

    // Segunda condición (31/8/2026, caso Ives): tampoco se muestra el menú si el
    // paciente está EN MEDIO de un flujo. Volver al saludo inicial ahí le borra
    // la lista de turnos que estaba mirando y lo manda al principio — que es
    // exactamente lo que pasó cuando respondió "5/10 15 hs." para elegir turno.
    // El paso guardado ya cubre el caso normal; esto es la red por si algún
    // camino del flujo vuelve a olvidarse de guardarlo.
    if (action.type === 'init_patient_detection' && !hayPasoPendiente && !dispatcherCtx.hasActiveFlow) {
      let menuMsg = await returnPatientToMenu(userPhoneNumber)
      let menuButtons: Array<{ id: string; title: string }> | undefined
      if (!menuMsg) {
        const det = await initializePatientDetection(
          userPhoneNumber, config.id, config.cliente_id, config.displayName, userMessage, undefined, undefined,
          config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config),
          config.clientePortalWeb,
        )
        menuMsg = det?.handled && det.message ? det.message : null
        menuButtons = (det as any)?.buttons
      }

      if (menuMsg) {
        const ctxMenu: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }
        await sendDirectResponse(ctxMenu, menuMsg, "router-interjection-menu", menuButtons)
        routerLogger.info('[Router intercalada] Menú principal mostrado (sin paso pendiente)')
        return true
      }
      // Sin menú disponible → ceder al pipeline antes que responder "no entendí".
      routerLogger.warn('[Router intercalada] No se pudo armar el menú — cede al pipeline')
      return false
    }

    // Si llegamos hasta acá con derive_external es porque shouldOfferHuman ya dio
    // false (clínica sin humanSupport activo o fuera de horario) — el bloque de más
    // arriba intercepta el caso "ofrecer atención humana" antes de este punto. Acá
    // se trata como send_and_return: respondemos la consulta con el teléfono y
    // retomamos el paso.
    const answer = (action.type === 'send_and_return' || action.type === 'derive_external')
      ? action.message.replace(/\n*Si necesit[aá]s gestionar un turno,?\s*escribime y te ayudo\.?\s*$/i, '').trimEnd()
      : ''

    // Componer UN mensaje natural (IA) que responda la consulta y retome el paso con
    // fluidez, conservando las opciones numeradas. Fallback determinístico si falla.
    let message: string | null = null
    if (typeof stepPrompt === 'string' && stepPrompt.trim()) {
      message = await composeReentryMessage({ answer, stepPrompt })
    }
    if (!message) {
      message = answer || 'Perdón, no entendí tu mensaje.'
      if (typeof stepPrompt === 'string' && stepPrompt.trim() && !message.includes(stepPrompt.trim().slice(0, 25))) {
        message += `\n\n${TRANSITION}\n\n${stepPrompt.trim()}`
      }
    }

    const ctxDirect: DirectResponseContext = {
      phoneNumberId: value.metadata.phone_number_id,
      accessToken: config.accessToken,
      userPhoneNumber,
      configId: config.id,
      clienteId: config.cliente_id,
    }
    // Re-adjuntar los botones del paso (si los tenía), así el re-prompt no los pierde.
    const stepButtons = await getStepButtons(userPhoneNumber, config.id)
    await sendDirectResponse(ctxDirect, message, "router-interjection-resume", stepButtons || undefined)
    routerLogger.info('[Router intercalada] Consulta respondida + paso retomado', { conBotones: !!(stepButtons && stepButtons.length) })
    return true
  } catch (error) {
    routerLogger.error('[Router intercalada] Error — cede al pipeline', error as Error)
    return false
  }
}

// Modificar la función handleMessage para usar la cola por usuario
export async function handleMessage(value: any) {


  try {
    // Verificar si hay mensajes
    if (!value.messages || value.messages.length === 0) {
      console.warn("[WHATSAPP] No se encontraron mensajes en el webhook.")
      return
    }

    // Extraer información del mensaje
    const message = value.messages[0]

    // Verificar si el mensaje ya ha sido procesado
    const messageId = message.id
    if (await isMessageProcessed(messageId)) {
      return
    }

    // Marcar el mensaje como procesado inmediatamente para evitar condiciones de carrera
    await markMessageAsProcessed(messageId)

    const userPhoneNumber = normalizePhoneNumber(message.from)
    const extractedContent = extractMessageContent(message)
    let userMessage = extractedContent.content
    const originalMessage = userMessage
    const audioId = extractedContent.audioId
    const audioMimeType = extractedContent.audioMimeType
    /** Archivo que mandó el paciente, si mandó alguno. Ver el bloque ARCHIVO ENTRANTE. */
    const mediaEntrante = extractedContent.media

    /**
     * Cuándo MANDÓ el paciente su mensaje (19/10/2026).
     *
     * ── El mensaje que aparecía después de su propia respuesta ────────────
     *
     * Todos los guardados del mensaje del paciente usaban
     * `new Date().toISOString()`, o sea la hora en que ESTE proceso llega a
     * guardarlo. Casi siempre da igual, porque se guarda antes de contestar.
     * Pero en el camino del botón "Cancelar" del recordatorio el orden era al
     * revés —primero se respondía, después se guardaba— y el panel, que ordena
     * por timestamp, mostraba la respuesta del bot ANTES del mensaje que la
     * provocó. Reportado el 19/10/2026 en Clinica de la Visión.
     *
     * Arreglar ese caso puntual alcanza para ese caso. Fechar con la hora del
     * webhook lo arregla por construcción en todos: el paciente mandó su
     * mensaje antes de que nosotros pudiéramos responderlo, así que su
     * timestamp es necesariamente anterior al de cualquier respuesta nuestra,
     * sin importar en qué orden corra el código.
     *
     * `normalizarMomento` es el mismo que usa la ventana de 24 h — WhatsApp
     * manda segundos como string— y cae a la hora actual si el webhook no lo
     * trae o viene roto.
     */
    const momentoDelPaciente = () => normalizarMomento(message.timestamp)

    console.info(`[WHATSAPP] Mensaje de ${userPhoneNumber}: "${userMessage.substring(0, 50)}${userMessage.length > 50 ? '...' : ''}" (${message.type})`)

    // Obtener la configuración de WhatsApp
    const config = await getWhatsAppConfigByPhoneId(value.metadata.phone_number_id)

    if (!config) {
      console.error(
        `[WHATSAPP] Configuración no encontrada para el número de teléfono ID: ${value.metadata.phone_number_id}`,
      )
      return
    }

    // ============================================================================
    // VENTANA DE ATENCIÓN DE 24 HORAS (15/9/2026)
    // ============================================================================
    // Cualquier mensaje del paciente reabre la ventana durante la cual WhatsApp
    // permite responderle libremente (texto, imágenes, documentos). El panel de
    // atención necesita ese dato para avisarle al agente antes de que escriba o
    // adjunte algo, en vez de dejar que WhatsApp lo rechace después.
    //
    // Se registra ACÁ, antes de los filtros de stickers y emojis, justamente
    // porque esos mensajes también reabren la ventana del lado de WhatsApp: si
    // los descartáramos antes de registrarlos, el panel le diría al agente que
    // la ventana está cerrada cuando en realidad está abierta, y le bloquearía
    // un envío válido.
    //
    // Se espera, aunque sea un solo SET a Redis: en serverless, una promesa
    // sin await puede quedar sin ejecutar cuando la función termina y el
    // contenedor se congela. Perder este registro hace que el panel muestre
    // "cerrada" o "desconocida" con la ventana abierta. La función se traga sus
    // propios errores, así que esto nunca interrumpe la atención al paciente.
    await registrarMensajeEntrante(config.id, userPhoneNumber, message.timestamp)

    // ============================================================================
    // CONTACTO BLOQUEADO (19/10/2026)
    // ============================================================================
    // La clínica bloqueó este número desde el panel. No se le responde, no
    // arranca ningún flujo, no se deriva a un humano y no se notifica a nadie.
    //
    // El mensaje SÍ se guarda: la clínica tiene que poder ver qué siguió
    // mandando antes de decidir si lo desbloquea. Lo que se corta es la
    // respuesta, que además es lo único que cuesta plata.
    //
    // Va acá, y no antes, por dos motivos. El registro de la ventana de 24 h
    // de arriba refleja un hecho de WhatsApp que pasó igual, bloqueado o no;
    // falsearlo haría que el panel le mienta al agente el día que desbloquee.
    // Y abajo empiezan los flujos: cualquier corte posterior ya habría dejado
    // al contacto entrar en alguno.
    if (await estaBloqueado(config.id, userPhoneNumber)) {
      console.info(`[BLOQUEO] Mensaje de ${userPhoneNumber} descartado (contacto bloqueado)`)
      if (userMessage) {
        await saveConversationMessage({
          id: nanoid(),
          role: "user",
          content: userMessage,
          timestamp: momentoDelPaciente(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
        })
      }
      // Se cuenta como recibido y NO como procesado: no hicimos nada con él.
      await updateWhatsAppStats(config.id, { messagesReceived: 1 })
      return
    }

    // ============================================================================
    // «ACEPTAR CONVERSACIÓN»: EL BOT NO CONTESTA (9/10/2026)
    // ============================================================================
    // El paciente acaba de autorizar que la clínica le escriba, tocando el botón
    // de la plantilla de reapertura. Ese toque tiene un solo propósito: abrir la
    // ventana de 24 h, que es exactamente lo que acaba de hacer la línea de
    // arriba. No es una pregunta, no pide nada, y no hay que responderlo.
    //
    // Sin este corte, el bot trata el toque como un mensaje cualquiera. Y es
    // peor que una respuesta de más: `extractMessageContent` devuelve el TEXTO
    // del botón —"Aceptar conversación"— antes que el payload, así que lo que
    // llega al detector de menú es una frase en español que puede matchear con
    // cualquier opción. El paciente autoriza la conversación y recibe el menú
    // automático en lugar del agente que lo estaba esperando.
    //
    // Por eso se lee `message.button.payload` directamente y no el contenido ya
    // extraído: el payload es el único dato que identifica este toque sin
    // ambigüedad, y la extracción lo tapa.
    //
    // El `handleReabrir` del panel ya pausó el bot antes de enviar la plantilla,
    // así que en el camino normal esta guarda es redundante. Está igual porque
    // las dos protecciones fallan distinto: la pausa se puede haber perdido
    // —Redis caído al pausar, conversación reanudada a mano, invitación enviada
    // desde otra parte en el futuro— y el costo de equivocarse lo paga el
    // paciente, que queda hablando con un menú.
    if (message.type === "button" && message.button?.payload === PAYLOAD_BOTON_REAPERTURA) {
      console.info(`[REAPERTURA] ${userPhoneNumber} aceptó la conversación; el bot no responde`)

      // Se guarda para que el panel lo muestre en el hilo. Sin esto, el agente
      // ve que la ventana se abrió pero no por qué, y el historial salta del
      // envío de la plantilla a su propia respuesta.
      await saveConversationMessage({
        id: messageId,
        role: "user",
        content: "Aceptó la conversación",
        timestamp: momentoDelPaciente(),
        phoneNumber: userPhoneNumber,
        configId: config.id,
      }).catch((error) => console.error("[REAPERTURA] No se pudo guardar la aceptación:", error))

      // Marca la invitación como respondida. Es lo que permite medir cuántas
      // plantillas se pagan y nadie contesta.
      await registrarRespuesta(config.id, userPhoneNumber).catch((error) =>
        console.error("[REAPERTURA] No se pudo registrar la respuesta:", error),
      )

      return
    }

    // Ignorar stickers, reacciones e iconos (mensajes de texto compuestos únicamente por emojis)
    if (message.type === "sticker" || message.type === "reaction") {
      return
    }

    // Ignorar mensajes de texto compuestos únicamente por emojis/iconos.
    // Nota: ️ (variation selector) y ‍ (ZWJ) son parte de secuencias emoji
    // pero NO están cubiertos por \p{Emoji}, por lo que se incluyen explícitamente.
    if (
      message.type === "text" &&
      userMessage &&
      /^[\p{Emoji}\p{Emoji_Presentation}\p{Extended_Pictographic}\u{FE0E}\u{FE0F}\u{200D}\s]+$/u.test(userMessage.trim()) &&
      !/[\p{L}\p{N}]/u.test(userMessage)
    ) {
      return
    }

    // ============================================================================
    // AUDIO → TEXTO, ANTES DE RUTEAR (14/9/2026)
    // ============================================================================
    // Hasta acá los audios se transcribían en processIndividualMessage, que corre
    // DESPUÉS de toda la cascada de ruteo de esta función. Consecuencia: las 24
    // compuertas de abajo filtran por `message.type` y ninguna acepta "audio",
    // así que un audio las atravesaba todas sin que ninguna lo mirara — el
    // dispatcher, los interceptores de confirmación, el NLU fallback — y caía al
    // asistente de texto libre. Un paciente recibía un trato completamente
    // distinto según hablara o escribiera lo mismo. El caso que lo destapó: una
    // nota de voz con una queja terminó en el corte por "uso indebido", en vez
    // de tratarse como la queja que era (14/9/2026, tel. 1132779363).
    //
    // Transcribir acá arriba hace que el texto resultante recorra exactamente el
    // mismo camino que si lo hubieran tipeado. Se normaliza `message.type` a
    // "text" en vez de tocar las 24 condiciones: un solo punto de cambio, y
    // ninguna queda olvidada. Los datos del audio (audioId/audioMimeType) siguen
    // disponibles en sus propias variables para el reproductor del panel.
    let mensajeGuardadoComoAudio = false

    if (message.type === "audio" && audioId) {
      try {
        // Se descarga UNA vez y sirve para dos cosas: transcribir y guardar el
        // original, para poder escuchar en el panel qué dijo realmente el
        // paciente cuando la transcripción no cierra.
        const audioBuffer = await downloadWhatsAppMedia(audioId, config.accessToken)
        void saveConversationAudio(config.id, userPhoneNumber, audioId, audioBuffer, audioMimeType).catch(() => {})

        const transcription = await transcribeAudio(audioBuffer, audioMimeType)

        if (!transcription || !transcription.trim()) {
          const errorMessage =
            "Lo siento, no pude entender el audio que enviaste. ¿Podrías intentar nuevamente o enviar tu mensaje por escrito?"
          await saveConversationMessage({
            id: nanoid(),
            role: "assistant",
            content: errorMessage,
            timestamp: new Date().toISOString(),
            phoneNumber: userPhoneNumber,
            configId: config.id,
            messageType: "error",
          })
          await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, errorMessage)
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        userMessage = transcription
        // El mensaje del paciente se guarda acá, con el id del audio para que el
        // panel ofrezca el reproductor. El guardado genérico de más abajo se
        // saltea este caso para no duplicar la burbuja.
        await saveConversationMessage({
          id: nanoid(),
          role: "user",
          content: transcription,
          timestamp: momentoDelPaciente(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
          messageType: "audio",
          audioMessageId: audioId,
        })
        appendToHistory(userPhoneNumber, { role: 'user', text: transcription, timestamp: Date.now() }).catch(() => {})
        mensajeGuardadoComoAudio = true

        // A partir de acá es un mensaje de texto a todos los efectos del ruteo.
        message.type = "text"
        console.info(`[WHATSAPP] Audio transcripto y ruteado como texto: "${transcription.substring(0, 60)}"`)
      } catch (transcriptionError) {
        console.error(`[WHATSAPP] ❌ Error transcribiendo audio:`, transcriptionError)
        const errorMessage =
          "Lo siento, hubo un problema al procesar tu mensaje de voz. ¿Podrías intentar nuevamente o enviar tu mensaje por escrito?"
        await saveConversationMessage({
          id: nanoid(),
          role: "assistant",
          content: errorMessage,
          timestamp: new Date().toISOString(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
          messageType: "error",
        })
        await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, errorMessage)
        await updateWhatsAppStats(config.id, { errors: 1 })
        return
      }
    }

    // Verificar si es una conversación user-initiated (sin template o fuera de ventana 24h)
    // Solo verificar si hay cliente_id configurado para el tracking de estadísticas
    if (config.cliente_id) {
      await checkAndTrackUserInitiated(config.cliente_id, userPhoneNumber)
    }

    // 🆕 Recordatorios de reintento (17/7/2026): CUALQUIER respuesta del paciente
    // cancela los recordatorios de reintento (24h / segundo / último) que
    // todavía estén pendientes en QStash — ya no tiene sentido insistir si
    // el paciente ya contestó. Best-effort: nunca debe bloquear el mensaje.
    cancelPendingReminders(config.id, userPhoneNumber).catch((error) => {
      console.warn("[WHATSAPP] Error cancelando recordatorios pendientes (no crítico):", error)
    })

    // ============================================================================
    // ENCUESTA POSTOPERATORIA (3/11/2026)
    // ============================================================================
    //
    // Va ANTES de todas las compuertas de abajo, y después de la transcripción
    // de audio. Las dos cosas importan:
    //
    // · Antes, porque los payloads ENCUESTA_CONFORME / ENCUESTA_DISCONFORME no
    //   matchean con el ruteo de botones de más abajo —`accionDelBoton`, que
    //   devuelve null para ellos— y hasta hoy caían al asistente de texto
    //   libre. Un paciente que tocaba "Molestia o
    //   disconformidad" recibía una respuesta improvisada sobre turnos.
    //
    // · Después del audio, porque una molestia postoperatoria contada en una
    //   nota de voz tiene que derivar igual que una escrita. Acá `userMessage`
    //   ya es el texto transcripto.
    //
    // Sólo hace algo si hay una encuesta abierta para este paciente (siete
    // días) o si tocó uno de los dos botones. Fuera de eso devuelve
    // "no_era_encuesta" y el mensaje sigue su camino normal: ver la nota de
    // lib/encuestas/encuesta-postoperatoria.ts sobre por qué la ventana existe.
    {
      const resultadoEncuesta = await atenderRespuestaDeEncuesta({
        payload: message.type === "button" ? message.button?.payload : undefined,
        texto: message.type === "text" ? userMessage : undefined,
        entorno: {
          configId: config.id,
          clienteId: config.cliente_id || "",
          telefono: userPhoneNumber,
          responder: async (texto, etiqueta) => {
            await sendDirectResponse(
              {
                phoneNumberId: value.metadata.phone_number_id,
                accessToken: config.accessToken,
                userPhoneNumber,
                configId: config.id,
                clienteId: config.cliente_id,
              },
              texto,
              etiqueta,
            )
          },
          // El botón que abre la encuesta: un CTA URL, el mismo mecanismo que
          // el enlace del portal. Se guarda en el historial con la URL adentro
          // porque si no, un agente abre la conversación y ve que el bot dejó
          // de responder — y además es el dato para reproducir lo que ve el
          // paciente si algo falla.
          responderConBoton: async ({ texto, url, textoDelBoton }) => {
            await enviarMensajeConEnlace(
              value.metadata.phone_number_id,
              config.accessToken,
              construirMensajeConEnlace({
                to: userPhoneNumber,
                cuerpo: texto,
                url,
                textoDelBoton,
              }),
            )
            await saveConversationMessage({
              id: nanoid(),
              role: "assistant",
              content: `${texto}\n\n[Encuesta enviada: ${url}]`,
              timestamp: new Date().toISOString(),
              phoneNumber: userPhoneNumber,
              configId: config.id,
            }).catch((error) =>
              console.error("[ENCUESTA] No se pudo guardar el mensaje en el historial:", error),
            )
          },
          atencionHumanaHabilitada: async () => (await getEffectiveFeatureFlags(config.id)).humanSupport,
          // Mira también los días cargados como sin atención, no sólo la
          // grilla: un feriado tiene que contar como "no hay nadie" igual que
          // las 3 de la mañana.
          enHorario: async () =>
            (
              await evaluarAtencionHumanaDeLaClinica(
                config.id,
                config.timezone || "America/Argentina/Buenos_Aires",
              )
            ).disponible,
          abrirSesion: async ({ motivo, resumen }) => {
            // El hilo, con el mismo patrón que las otras derivaciones: si no se
            // puede resolver, vacío. Una sesión sin hilo se atiende igual; una
            // derivación que no se abre por eso, no.
            const { threadId } = await getThreadForUser(userPhoneNumber, config.id).catch(() => ({
              threadId: "",
            }))
            await createSupportSession({
              phoneNumber: userPhoneNumber,
              configId: config.id,
              tenantId: config.cliente_id || "unknown",
              threadId: threadId || "",
              assistantId: config.whatsappAssistantId || "",
              displayName: config.displayName || config.id,
              reason: motivo,
              // Alta: es un paciente operado refiriendo un síntoma. Es la
              // única cola del panel donde esperar tiene un costo clínico.
              priority: "high",
              summary: resumen,
            })
          },
          // `ultimaSalida`: si la clínica no atiende por el panel, el teléfono
          // es el único camino que le queda al paciente. Ver telefonoParaMensajes.
          telefonoDeDerivacion: telefonoParaMensajes(config, { ultimaSalida: true }),
        },
      })

      if (resultadoEncuesta !== "no_era_encuesta") {
        console.info(`[ENCUESTA] ${userPhoneNumber}: atendida (${resultadoEncuesta})`)
        return
      }
    }

    // ============================================================================
    // INTERCEPTOR GLOBAL DE BOTONES DE MENÚ PRINCIPAL
    // Si el usuario presiona un botón del menú principal ("Solicitar turno", "Turno familiar",
    // "Otra consulta") durante CUALQUIER sub-flujo activo, se interrumpe ese flujo y se
    // ejecuta la acción del botón. Detectamos por TÍTULO (no ID) para evitar colisiones.
    // ============================================================================
    if (message.type === "interactive" && message.interactive?.type === "button_reply") {
      const _btnTitle = (message.interactive.button_reply?.title || "").toLowerCase().trim()
      const GLOBAL_MENU_BUTTONS: Record<string, string> = {
        "solicitar turno":    "1",
        "turno para familiar": "2",
        "otra consulta":       "3",
      }
      // El botón de "otra consulta" puede tener un título propio por cliente
      // (22/9/2026). Sin esto, el cliente que lo personaliza pierde el
      // interceptor global: tocar ese botón dentro de un sub-flujo dejaría de
      // interrumpirlo y el paciente quedaría atrapado donde estaba.
      // `esBotonOtraConsulta` acepta también el título por defecto, porque los
      // menús enviados antes del cambio siguen en el chat con los botones viejos.
      const globalNumericId =
        GLOBAL_MENU_BUTTONS[_btnTitle] ??
        (esBotonOtraConsulta(_btnTitle, config.botonOtraConsulta) ? "3" : undefined)
      if (globalNumericId) {
        console.log(`[v0] [GLOBAL_BTN] Botón global detectado: "${_btnTitle}" → id="${globalNumericId}"`)
        // Limpiar TODOS los sub-flujos activos
        await clearFlowState(userPhoneNumber, config.id)
        await clearBookingFlowState(userPhoneNumber, config.id)
        await clearExistingPatientFlow(userPhoneNumber)
        await clearNewPatientFlow(userPhoneNumber, config.id)
        // Intentar resetear el flujo de detección al menú principal
        let resetOk = await resetDetectionToMainMenu(userPhoneNumber)
        if (!resetOk) {
          // Estado de detección expirado: restaurar desde caché identified_patient
          resetOk = await restoreDetectionStateFromCache(userPhoneNumber)
        }
        console.log(`[v0] [GLOBAL_BTN] resetOk=${resetOk}, userMessage será "${globalNumericId}"`)
        if (resetOk) {
          // Sobrescribir userMessage con el ID numérico para que el handler de detección lo procese
          userMessage = globalNumericId
        }
        // Si resetOk=false: el bloque SPRINT9A re-detectará al paciente y mostrará el menú
      }
    }

    // ============================================================================
    // OPCIÓN FUERA DEL MENÚ: RE-PREGUNTAR, NUNCA REINICIAR (14/9/2026)
    // ============================================================================
    // Caso Marta: se le mostró un menú de DOS opciones (su obra social no permite
    // agendar por el bot, así que esa opción ni figuraba), contestó "3", ninguna
    // capa lo reconoció, el mensaje cayó hasta el fondo de la cascada — y el
    // fondo REINICIA. La saludaron de nuevo como si recién llegara y le
    // ofrecieron agendar un turno que un mensaje antes le habían dicho que no
    // podía sacar.
    //
    // Se valida contra las opciones que enumera el texto del último paso, no
    // contra los botones guardados: los botones son 3 como máximo y una lista de
    // turnos ofrece 20 números. Ver opciones-ofrecidas.ts.
    if (message.type === "text" && userMessage) {
      const textoDelPaso = await getStepPrompt(userPhoneNumber, config.id).catch(() => null)
      const seleccion = evaluarSeleccionFueraDeMenu(userMessage, textoDelPaso)

      if (seleccion.fueraDeMenu && textoDelPaso) {
        const ctxFueraDeMenu: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }
        const botonesDelPaso = await getStepButtons(userPhoneNumber, config.id).catch(() => null)

        console.info(`[OPCIONES] "${seleccion.elegida}" no está en el menú (disponibles: ${seleccion.disponibles.join(', ')}) — se re-pregunta`)
        await sendDirectResponse(
          ctxFueraDeMenu,
          `La opción ${seleccion.elegida} no está disponible. Elegí ${listarOpciones(seleccion.disponibles)}:\n\n${textoDelPaso}`,
          // Phase de re-pregunta: no debe pisar el paso real que está repitiendo.
          "router-fallback-resume",
          botonesDelPaso || undefined,
        )
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return
      }
    }

    // ============================================================================
    // INTERCEPTAR RESPUESTAS DE FLUJOS PENDIENTES (doble confirmacion cancelacion, etc)
    // Esto permite responder directamente sin pasar por OpenAI
    // ============================================================================
    if (message.type === "text" || message.type === "button" || message.type === "interactive") {
      // Verificar si hay un flujo pendiente activo antes de invocar el handler,
      // para guardar el mensaje del usuario PRIMERO y así preservar el orden correcto
      // en el monitor de conversaciones (usuario → bot, no bot → usuario).
      const pendingFlowState = await getFlowState(userPhoneNumber, config.id)
      if (pendingFlowState) {
        await saveConversationMessage({
          id: nanoid(),
          role: "user",
          content: userMessage,
          timestamp: momentoDelPaciente(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
        })
      }

      const flowResult = await handlePendingFlowResponse(
        userMessage,
        userPhoneNumber,
        config,
        value.metadata.phone_number_id,
        value
      )
      
      // Si fue true, la respuesta fue manejada completamente
      if (flowResult === true) {
        // El mensaje del usuario ya fue guardado antes de llamar a handlePendingFlowResponse
        return
      }
      
      // Si fue un objeto especial (reagendamiento), iniciar el flujo directamente
      if (flowResult && typeof flowResult === 'object' && flowResult.type === 'route_to_reagendamiento') {

        try {
          // Usar turno_cancelado (preservado por clearAppointmentTurnos) como fuente de IDs.
          // Si por algún motivo no existe, intentar fallback a turnos[turnoIndex] (datos legados).
          const turnoCanceladoSnap: ChatbotDataTurnoCancelado | undefined =
            flowResult.chatbotData.turno_cancelado ||
            (flowResult.chatbotData.turnos[flowResult.turnoIndex]
              ? {
                  fecha: flowResult.chatbotData.turnos[flowResult.turnoIndex].fecha,
                  hora: flowResult.chatbotData.turnos[flowResult.turnoIndex].hora,
                  profesional: flowResult.chatbotData.turnos[flowResult.turnoIndex].profesional,
                  profesional_id: flowResult.chatbotData.turnos[flowResult.turnoIndex].profesional_id,
                  sede: flowResult.chatbotData.turnos[flowResult.turnoIndex].sede,
                  sede_id: flowResult.chatbotData.sede_id,
                  direccion: flowResult.chatbotData.turnos[flowResult.turnoIndex].direccion,
                  agenda_id: flowResult.chatbotData.turnos[flowResult.turnoIndex].agenda_id,
                }
              : undefined)

          if (!turnoCanceladoSnap) {
            console.error(`[WHATSAPP] No se encontró turno_cancelado ni turnos[${flowResult.turnoIndex}] para reagendamiento`)
            await sendWhatsAppMessage(
              value.metadata.phone_number_id,
              config.accessToken,
              userPhoneNumber,
              "Lo siento, hubo un error al iniciar el proceso de reagendamiento. Por favor, intentá nuevamente."
            )
            return
          }

          const functionArgs = {
            paciente: {
              nombres: flowResult.chatbotData.paciente.nombres,
              apellido: flowResult.chatbotData.paciente.apellido,
              dni: flowResult.chatbotData.paciente.dni,
              telefono: flowResult.chatbotData.paciente.telefono,
              // Preservar obra social para el resumen de confirmación y la reserva
              obra_social_id: flowResult.chatbotData.paciente.obra_social_id,
              obra_social_nombre: flowResult.chatbotData.paciente.obra_social_nombre,
            },
            turno_cancelado: turnoCanceladoSnap,
          }

          // Encolar el mensaje con flag especial - processIndividualMessage maneja el thread
          await enqueueUserMessage(userPhoneNumber, {
            userMessage: `[SISTEMA_REAGENDAMIENTO]${JSON.stringify(functionArgs)}[/SISTEMA_REAGENDAMIENTO]`,
            messageType: "text",
            phoneNumberId: value.metadata.phone_number_id,
            config,
            audioId: undefined,
            audioMimeType: undefined,
            routeToReagendamiento: true,
            functionArgs,
          })

          return
        } catch (error) {
          console.error(`[WHATSAPP] Error preparando flujo de reagendamiento:`, (error as Error).message)
          await sendWhatsAppMessage(
            value.metadata.phone_number_id,
            config.accessToken,
            userPhoneNumber,
            "Lo siento, hubo un error al iniciar el proceso de reagendamiento. Por favor, intentá nuevamente."
          )
          return
        }
      }
    }

    // ============================================================================
    // PORTAL WEB: BOTÓN "REPROGRAMAR TURNO" DEL RECORDATORIO (22/9/2026)
    // ============================================================================
    // Cuando el cliente tiene el portal activo, este botón deja de abrir una
    // conversación de cuatro a seis mensajes y pasa a ser uno solo con un
    // enlace. Confirmar y cancelar siguen resolviéndose acá: ya son un toque y
    // mandar al paciente a un sitio web para eso sería peor y más caro en
    // abandono.
    //
    // Se resuelve antes que el resto del ruteo por el mismo motivo que el
    // audio y los archivos: si el mensaje sigue bajando por el embudo, alguna
    // capa lo interpreta como texto libre y arranca el flujo viejo.
    //
    // `derivarAlPortal` devuelve false ante cualquier problema —el switch
    // apagado, Redis caído, la URL sin dominio— y entonces seguimos con el
    // flujo conversacional de siempre. Activar el portal no puede romper nada.
    // ── La pausa por atención humana manda, también acá (1/10/2026) ──────
    //
    // Este bloque se adelantó al ruteo normal a propósito, y al hacerlo se
    // adelantó también al chequeo de `isConversationPaused`, que vive más
    // abajo. Consecuencia: un paciente con una sesión de soporte abierta que
    // toca un botón de un recordatorio viejo —siguen vivos en su chat— recibía
    // la respuesta del bot encima del agente que lo estaba atendiendo. En el
    // chatbot original los botones se procesaban DESPUÉS de la pausa y eso no
    // pasaba.
    //
    // Se chequea sólo dentro de este bloque: el camino de archivos de más
    // arriba también corre antes de la pausa, pero ése está hecho a propósito
    // así (`registrarArchivoEntrante` sabe qué hacer con una sesión ya
    // abierta). Acá no hay nada que decidir: si hay un humano atendiendo, el
    // bot no habla.
    const pausadaPorHumano =
      usaPortal(config) &&
      (message.type === "button" || message.interactive?.type === "button_reply")
        ? await isConversationPaused(config.id, userPhoneNumber).catch(() => false)
        : false

    if (
      usaPortal(config) &&
      !pausadaPorHumano &&
      (message.type === "button" || message.interactive?.type === "button_reply")
    ) {
      const boton =
        message.type === "button"
          ? { text: message.button?.text, payload: message.button?.payload }
          : { text: message.interactive?.button_reply?.title, payload: message.interactive?.button_reply?.id }

      // ── Reagendar Y cancelar (25/9/2026) ────────────────────────────────
      //
      // La cancelación también va al portal. No es prolijidad: por chat cuesta
      // cuatro mensajes —recordatorio, "confirmá tu decisión", "cancelado,
      // ¿reagendás?" y el flujo de turnos— y con el cobro por mensaje eso se
      // paga entero. Con el enlace son dos, y el paciente ve "cambiar de
      // horario" ANTES de cancelar, no después.
      //
      // "Confirmar asistencia" NO entra acá: ya se resuelve en un mensaje, y
      // mandarlo a una web sería agregarle un paso a lo más simple que hace.
      const accionDelRecordatorio = accionDelBoton(boton)
      if (accionDelRecordatorio === "reagendar" || accionDelRecordatorio === "cancelar") {
        const contextoDelTurno = await getAppointmentContext(userPhoneNumber, config.id).catch(() => null)
        const datosDelPaciente = datosDesdeElContexto(contextoDelTurno)

        // ── Cancelar se resuelve en el chat, no en el portal (29/9/2026) ───
        //
        // Este botón mandaba al portal, con el argumento de que una
        // cancelación por chat cuesta cuatro mensajes y por enlace cuesta uno.
        // El argumento era correcto y aun así la decisión estaba mal.
        //
        // Lo que no pesaba en esa cuenta: el que toca "Cancelar" ya decidió.
        // Sacarlo de WhatsApp, abrirle un navegador y pedirle que confirme en
        // una web es mucha fricción para la gestión más simple del sistema —y
        // la fricción, en este público, no se paga en mensajes: se paga en
        // gente que no cancela y no aparece, que para la clínica es peor que
        // cuatro mensajes.
        //
        // El reagendamiento SÍ sigue yendo al portal, y no se pierde: cuando
        // la cancelación se confirma, el mensaje de "listo, lo cancelamos"
        // lleva el botón para sacar otro turno —sólo si ese turno admitía
        // reagendamiento, que es la regla de siempre—. Ver el manejo de
        // `awaiting_cancel_confirmation` y `awaiting_reschedule_choice`.
        //
        // Se entra al mismo flujo que el menú, no a una copia: el estado
        // `awaiting_cancel_confirmation` y el mensaje de doble confirmación
        // son los mismos que usa la opción "Cancelar el turno médico".
        if (accionDelRecordatorio === "cancelar" && contextoDelTurno?.turnos?.length) {
          await setFlowState(userPhoneNumber, config.id, {
            type: 'awaiting_cancel_confirmation',
            createdAt: new Date().toISOString(),
            turnoIndex: 0,
          })

          // El mensaje del paciente se guarda ANTES de contestarle.
          //
          // Acá estaba al revés, y era el único lugar del archivo donde pasaba:
          // el panel ordena por timestamp y mostraba la doble confirmación
          // antes del "Cancelar" que la había provocado (reportado el
          // 19/10/2026, Clinica de la Visión). Con `momentoDelPaciente` el
          // orden ya no depende de esto —la hora sale del webhook—, pero el
          // código tiene que leerse en el orden en que pasan las cosas.
          await saveConversationMessage({
            id: nanoid(),
            role: "user",
            content: userMessage,
            timestamp: momentoDelPaciente(),
            phoneNumber: userPhoneNumber,
            configId: config.id,
          })

          await sendDirectResponse(
            {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            },
            buildCancelDoubleConfirmMessage(contextoDelTurno, 0),
            "cancel_flow",
            CANCEL_CONFIRM_BUTTONS,
          )
          await updateWhatsAppStats(config.id, { messagesReceived: 1, messagesProcessed: 1 })
          return
        }

        // ── Sin turno no hay nada que reprogramar ni cancelar (25/9/2026) ──
        //
        // Reportado: el paciente cancela desde el portal y después toca
        // "Reprogramar turno" en el mismo recordatorio. Al cancelar se borra el
        // contexto, así que el enlace salía SIN identidad; el portal lo llevaba
        // al calendario igual —para reagendar nunca pide el DNI, asume que el
        // token lo trae— y al confirmar el horario fallaba con "Nos faltan
        // algunos de tus datos".
        //
        // El error de fondo: dar por hecho que un enlace de reagendar siempre
        // viene con un turno atrás. Si no hay contexto no sabemos DE QUÉ turno
        // habla, y reprogramar "el turno" deja de tener sentido.
        //
        // Se convierte en un pedido de turno nuevo, que es lo que la persona
        // quiere de todos modos y el único flujo que sabe arrancar sin saber
        // quién es: pide el DNI, busca la ficha y sigue.
        const sinTurnoQueGestionar = !datosDelPaciente?.pacienteDNI
        const intencion = sinTurnoQueGestionar
          ? "nuevo_turno"
          : accionDelRecordatorio === "cancelar"
            ? "cancelar"
            : "reagendar"

        if (sinTurnoQueGestionar) {
          console.log(
            `[PORTAL] ${userPhoneNumber} tocó "${accionDelRecordatorio}" sin contexto de turno; se ofrece sacar uno nuevo`,
          )
        }

        const derivado = await derivarAlPortal({
          config,
          phoneNumberId: value.metadata.phone_number_id,
          userPhoneNumber,
          intencion,
          origen: "recordatorio",
          paciente: datosDelPaciente,
          // Explica por qué le llega un enlace de turno nuevo cuando pidió
          // reprogramar. Sin esto parecería que el bot no lo entendió.
          plantilla: sinTurnoQueGestionar ? PLANTILLA_SIN_TURNO : undefined,
        })

        if (derivado) {
          await saveConversationMessage({
            id: nanoid(),
            role: "user",
            content: userMessage,
            timestamp: momentoDelPaciente(),
            phoneNumber: userPhoneNumber,
            configId: config.id,
          })
          await updateWhatsAppStats(config.id, { messagesReceived: 1, messagesProcessed: 1 })
          return
        }
      }
    }

    // ============================================================================
    // ARCHIVO ENTRANTE (21/9/2026)
    // ============================================================================
    // El camino inverso al de los archivos que manda el panel. Se resuelve acá,
    // arriba de todo el ruteo, por el mismo motivo por el que el audio se
    // transcribe antes de rutear: un archivo no es una consulta que el asistente
    // pueda interpretar, y dejarlo bajar por el embudo lo convierte en un
    // mensaje vacío que ninguna condición mira.
    //
    // Las tres reglas, en orden:
    //
    //  1. Sin sesión de atención abierta → se deriva automáticamente, con el
    //     motivo "Envío de archivo". No se le pregunta al paciente si quiere
    //     atención humana ni se le pide que elija un motivo del menú, aunque el
    //     cliente esté en modo oferta: mandar un archivo YA es la intención.
    //  2. Si la clínica no tiene atención humana habilitada → se le avisa con
    //     claridad que no podemos recibir archivos. Es lo único honesto: nadie
    //     del otro lado va a poder abrirlo.
    //  3. Si ya hay una sesión, `registrarArchivoEntrante` decide: si está
    //     esperando agente le suma el archivo al motivo; si un agente ya la
    //     tiene abierta, el archivo aparece solo en la conversación.
    //
    // El conteo y el lock viven en registrarArchivoEntrante (lib/human-support.ts),
    // porque cinco fotos seguidas son cinco webhooks sin serializar entre sí.
    if (mediaEntrante) {
      const mensajeId = nanoid()
      const ahora = new Date().toISOString()

      // Lo primero es guardar la referencia. El media_id vive 7 días y no hay
      // forma de recuperarlo después: pase lo que pase con el ruteo, esto no se
      // puede perder.
      await saveConversationMessage({
        id: mensajeId,
        role: "user",
        content: userMessage,
        timestamp: ahora,
        phoneNumber: userPhoneNumber,
        configId: config.id,
        media: mediaEntrante,
      })
      appendToHistory(userPhoneNumber, { role: "user", text: userMessage, timestamp: Date.now() }).catch(() => {})
      await updateWhatsAppStats(config.id, { messagesReceived: 1 })

      const flagsArchivo = await getEffectiveFeatureFlags(config.id)

      // ── Regla 2: la clínica no recibe archivos ────────────────────────────
      if (!flagsArchivo.humanSupport) {
        // Por el mismo embudo que el resto: si es el primer mensaje del día, el
        // paciente tiene que saber que le está contestando una IA antes de que
        // le digamos que no podemos abrir su estudio.
        const aviso = await presentarSiCorresponde(
          mensajeSinAtencionHumana(config.displayName),
          config.id,
          userPhoneNumber,
        )
        await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, aviso)
        await saveConversationMessage({
          id: nanoid(),
          role: "assistant",
          content: aviso,
          timestamp: new Date().toISOString(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
        })
        appendToHistory(userPhoneNumber, { role: "bot", text: aviso, timestamp: Date.now() }).catch(() => {})
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        console.log(`[ARCHIVO_ENTRANTE] ${userPhoneNumber}: atención humana deshabilitada, se avisó al paciente`)
        return
      }

      // ── Reglas 1 y 3: derivar, o sumar a la sesión que ya existe ──────────
      let hilo = ""
      try {
        hilo = (await getThreadForUser(userPhoneNumber, config.id)).threadId
      } catch {
        // Sin thread la sesión se crea igual: el agente no lo necesita para
        // leer la conversación, y quedarse sin derivar sería mucho peor.
      }

      const registro = await registrarArchivoEntrante({
        configId: config.id,
        phoneNumber: userPhoneNumber,
        tenantId: config.cliente_id || "unknown",
        threadId: hilo,
        assistantId: config.whatsappAssistantId,
        displayName: config.displayName,
      })

      if (!registro) {
        // Redis caído. El archivo ya quedó en el historial; lo que no se pudo
        // fue derivar. Se lo decimos en vez de dejarlo esperando.
        const falla =
          "Recibí tu archivo, pero tuve un problema para derivarte con el equipo. " +
          "Por favor, escribinos de nuevo en unos minutos."
        await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, falla)
        console.error(`[ARCHIVO_ENTRANTE] ❌ No se pudo registrar la sesión para ${userPhoneNumber}`)
        return
      }

      if (registro.resultado === "en_curso") {
        // Otro archivo del mismo paciente está creando la sesión en este mismo
        // instante. Este ya quedó en el historial de la conversación, que es de
        // donde el panel arma los mensajes: no hay nada más que hacer y no hay
        // nada que avisarle. Decirle "hubo un problema" sería mentirle.
        console.log(`[ARCHIVO_ENTRANTE] ${userPhoneNumber}: derivación en curso en otro webhook`)
        return
      }

      // El archivo también va al historial de soporte, que es lo que lee el
      // panel. Con el MISMO id que el de arriba: el panel combina los dos
      // historiales y deduplica por id, y dos ids distintos duplicarían la
      // burbuja (ver la nota en app/api/support/media/route.ts).
      const mensajeDeSoporte: HumanSupportMessage = {
        id: mensajeId,
        sessionId: registro.session.id,
        role: "user",
        content: userMessage,
        timestamp: ahora,
        media: mediaEntrante,
      }

      // Se guarda igual esté la sesión esperando agente o ya asignada.
      //
      // El camino de los mensajes de texto usa `addPendingMessageToSession`
      // cuando la sesión está en `pending`, pero acá no sirve: ese campo
      // (`session.pendingMessages`) se escribe y no lo lee nadie —ninguna ruta
      // ni componente lo consulta— y su tipo (`ConversationMessage` de
      // lib/types.ts, que es OTRO distinto del de lib/conversations.ts) ni
      // siquiera tiene lugar para el adjunto. El archivo se perdería de vista
      // justo en el caso que más importa: la sesión que todavía nadie tomó.
      await saveSupportMessage(mensajeDeSoporte)

      // El archivo también entra a la conversación del chat. El adjunto se
      // guarda con el `mediaId` de WhatsApp tal cual: la ruta de media del
      // chat sabe resolver los dos orígenes. Lo que SÍ cambia es la duración —
      // WhatsApp conserva siete días lo que manda un paciente— y eso lo dice
      // el propio `disponibleHasta` del adjunto.
      if (atencionPorChatWeb(config)) {
        await agregarMensaje(config.cliente_id || "", userPhoneNumber, {
          id: mensajeId,
          rol: "paciente",
          texto: userMessage,
          enviadoEl: ahora,
          via: "whatsapp",
          media: mediaEntrante,
          sessionId: registro.session.id,
        })
      }

      // Solo se le avisa al paciente cuando la derivación es nueva. Si ya estaba
      // en atención, mandarle "te derivo" por cada foto sería ruido — y un
      // mensaje facturable por foto.
      if (registro.resultado === "creada") {
        // Si tenía una oferta de atención humana pendiente, ya no corresponde:
        // el archivo la respondió.
        await clearPendingHumanSupportOffer(config.id, userPhoneNumber).catch(() => {})

        const veredictoDelArchivo = await evaluarAtencionHumanaDeLaClinica(
          config.id,
          config.timezone || "America/Argentina/Buenos_Aires",
        )
        const horarios = veredictoDelArchivo.horarios
        const enHorario = veredictoDelArchivo.disponible

        // El texto vive en lib/media-entrante.ts, donde está testeado: las
        // palabras que usa deciden si el paciente recibe o no el saludo del
        // primer mensaje. Ver la nota de mensajeDerivacionPorArchivo.
        //
        // `formatSupportHoursForPatient` y no `formatSupportHoursLines`: esto va
        // en medio de una oración y la de líneas devuelve un array.
        const aviso = await presentarSiCorresponde(
          mensajeDerivacionPorArchivo(
            !enHorario && horarios.length > 0 ? formatSupportHoursForPatient(horarios) : undefined,
          ),
          config.id,
          userPhoneNumber,
        )

        await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, aviso)
        await saveConversationMessage({
          id: nanoid(),
          role: "assistant",
          content: aviso,
          timestamp: new Date().toISOString(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
        })
        appendToHistory(userPhoneNumber, { role: "bot", text: aviso, timestamp: Date.now() }).catch(() => {})
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
      }

      console.log(
        `[ARCHIVO_ENTRANTE] ${userPhoneNumber}: ${mediaEntrante.tipo} (${mediaEntrante.mimeType}) → sesión ${registro.session.id} (${registro.resultado})`,
      )
      return
    }

    const activeSession = await getActiveSessionByPhone(config.id, userPhoneNumber)

    if (activeSession) {

      // IMPORTANTE: un solo id compartido para el mensaje del paciente. El panel de soporte
      // (app/api/support/actions/route.ts GET) arma la lista de mensajes combinando el
      // historial general (saveConversationMessage) + el historial de soporte
      // (saveSupportMessage) y deduplica por "id" — si acá se generan dos ids distintos
      // (uno por cada guardado) el mismo mensaje del paciente queda duplicado en el panel.
      const patientMessageId = nanoid()

      // Guardar el mensaje en el historial de conversación
      await saveConversationMessage({
        id: patientMessageId,
        role: "user",
        content: userMessage,
        timestamp: momentoDelPaciente(),
        phoneNumber: userPhoneNumber,
        configId: config.id,
      })

      if (activeSession.status === "pending") {
        // Usuario aún esperando asignación - guardar mensaje como pendiente


        await addPendingMessageToSession(activeSession.id, {
          id: patientMessageId,
          from: "user",
          content: userMessage,
          timestamp: new Date().toISOString(),
        })

        // También a la conversación del chat, por lo mismo que en la rama de
        // abajo: lo que el paciente escribió tiene que estar donde él lo va a
        // buscar. Y acá más todavía, porque esta rama es la de la espera: es
        // el mensaje que va a querer releer mientras nadie le contesta.
        if (atencionPorChatWeb(config)) {
          await agregarMensaje(config.cliente_id || "", userPhoneNumber, {
            id: patientMessageId,
            rol: "paciente",
            texto: userMessage,
            enviadoEl: new Date().toISOString(),
            via: "whatsapp",
            sessionId: activeSession.id,
          })
        }

        // Opcional: enviar mensaje de confirmación
        const confirmMessage = "Tu mensaje ha sido recibido. Un agente te responderá pronto."
        await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, confirmMessage)

        await updateWhatsAppStats(config.id, { messagesReceived: 1 })
        return
      } else if (activeSession.status === "in_progress") {
        // Sesión activa con agente - guardar en historial de soporte


        const supportMessage: HumanSupportMessage = {
          id: patientMessageId,
          sessionId: activeSession.id,
          role: "user",
          content: userMessage,
          timestamp: new Date().toISOString(),
        }

        await saveSupportMessage(supportMessage)
        await updateWhatsAppStats(config.id, { messagesReceived: 1 })

        /**
         * ── Y a la conversación del chat web (5/11/2026) ─────────────────
         *
         * El paciente puede seguir escribiendo por WhatsApp aunque la clínica
         * atienda por el chat: es su teléfono y nadie le prohíbe nada. Su
         * mensaje tiene que quedar en la MISMA conversación, o abre el chat,
         * no ve lo que acaba de escribir y cree que no llegó.
         *
         * No se le contesta nada acá. Cuando el agente responda, el aviso de
         * siempre le va a llegar con el enlace —ver lib/atencion/aviso.ts— y
         * ése es el mensaje que lo trae al chat. Mandarle además un "te
         * respondemos allá" sería un mensaje facturable para decir algo que el
         * aviso ya dice.
         */
        if (atencionPorChatWeb(config)) {
          await agregarMensaje(config.cliente_id || "", userPhoneNumber, {
            id: patientMessageId,
            rol: "paciente",
            texto: userMessage,
            enviadoEl: supportMessage.timestamp,
            via: "whatsapp",
            sessionId: activeSession.id,
          })
        }

        // El mensaje se envia al agente a través de WebSocket o polling en la UI
        // No necesitamos enviar respuesta automática aquí
        return
      }
    }
    // </CHANGE>

    // Check if there's a pending human support offer awaiting patient response (Mode C)
    const pendingOffer = await getPendingHumanSupportOffer(config.id, userPhoneNumber)
    if (pendingOffer) {
      const normalized = userMessage.trim()
      const stage = pendingOffer.stage ?? "offer"

      // Guardar el mensaje del paciente en el historial (aplica a todas las ramas).
      const savePatientMsg = () =>
        saveConversationMessage({
          id: nanoid(),
          role: "user",
          content: userMessage,
          timestamp: momentoDelPaciente(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
        })

      // ── Etapa 1: confirmación 1/2 ─────────────────────────────────────────────
      if (stage === "offer") {
        if (normalized === "1") {
          // Aceptó → todavía NO creamos la sesión: le preguntamos el motivo (lista).
          await savePatientMsg()
          await setPendingHumanSupportOffer(config.id, userPhoneNumber, { ...pendingOffer, stage: "reason" })
          await sendHumanSupportReasonMenu(pendingOffer.phoneNumberId, pendingOffer.accessToken, userPhoneNumber, config.id)
          await updateWhatsAppStats(config.id, { messagesReceived: 1 })
          return
        } else if (normalized === "2") {
          // Declinó → si la oferta vino de una derivación, mandamos el teléfono
          // (declineMessage); si no, seguimos con la IA.
          await clearPendingHumanSupportOffer(config.id, userPhoneNumber)
          await savePatientMsg()
          const declineMsg =
            pendingOffer.declineMessage ||
            "Entendido. Seguís con el asistente virtual. Si necesitás algo más, avisame."
          await sendWhatsAppMessage(pendingOffer.phoneNumberId, pendingOffer.accessToken, userPhoneNumber, declineMsg)
          // Bug encontrado 18/8/2026: faltaba guardar la respuesta del bot en el historial.
          await saveConversationMessage({ id: nanoid(), role: "assistant", content: declineMsg, timestamp: new Date().toISOString(), phoneNumber: userPhoneNumber, configId: config.id })
          appendToHistory(userPhoneNumber, { role: 'bot', text: declineMsg, timestamp: Date.now() }).catch(() => {})
          await updateWhatsAppStats(config.id, { messagesReceived: 1 })
          return
        } else {
          // Respuesta no reconocida → re-ofrecer.
          // Si la oferta trae declineMessage, viene del gate de un solo botón
          // (offerHumanOrSendPhone): no mencionamos una opción "2" que no existe.
          // Si no, es la oferta explícita de 2 botones (handleDeriveToHuman).
          await savePatientMsg()
          const reOfferMsg = pendingOffer.declineMessage
            ? `Por favor respondé presionando 1 o el botón para que te conectemos con una persona del equipo. Si preferís seguir con el asistente, contame en qué te puedo ayudar.`
            : `Por favor elegí una opción:\n\n` +
              `1. Sí, quiero atención humana\n` +
              `2. No, sigo con el asistente`
          await sendWhatsAppMessage(pendingOffer.phoneNumberId, pendingOffer.accessToken, userPhoneNumber, reOfferMsg)
          // Bug encontrado 18/8/2026: faltaba guardar la respuesta del bot en el historial.
          await saveConversationMessage({ id: nanoid(), role: "assistant", content: reOfferMsg, timestamp: new Date().toISOString(), phoneNumber: userPhoneNumber, configId: config.id })
          appendToHistory(userPhoneNumber, { role: 'bot', text: reOfferMsg, timestamp: Date.now() }).catch(() => {})
          await updateWhatsAppStats(config.id, { messagesReceived: 1 })
          return
        }
      }

      // ── Etapa 2: selección del motivo ─────────────────────────────────────────
      const selected = HUMAN_SUPPORT_REASONS[normalized]
      if (!selected) {
        // Selección inválida → volver a mostrar el menú de motivos (lista).
        await savePatientMsg()
        await sendHumanSupportReasonMenu(pendingOffer.phoneNumberId, pendingOffer.accessToken, userPhoneNumber, config.id)
        await updateWhatsAppStats(config.id, { messagesReceived: 1 })
        return
      }

      // Motivo válido → crear la sesión con el motivo elegido (se refleja en el panel).
      await clearPendingHumanSupportOffer(config.id, userPhoneNumber)
      await savePatientMsg()
      try {
        await createSupportSession({
          phoneNumber: userPhoneNumber,
          configId: pendingOffer.configId,
          tenantId: pendingOffer.tenantId,
          threadId: pendingOffer.threadId,
          assistantId: pendingOffer.assistantId,
          displayName: pendingOffer.displayName,
          reason: selected.label,
          priority: selected.priority,
          summary: `Motivo indicado por el paciente: ${selected.label}.`,
        })
        const confirmMsg = `Perfecto, te derivo a atención humana de ${pendingOffer.displayName || "la clínica"} por: ${selected.label}. En unos instantes te van a atender.`
        await sendWhatsAppMessage(pendingOffer.phoneNumberId, pendingOffer.accessToken, userPhoneNumber, confirmMsg)
        // Bug encontrado 18/8/2026: faltaba guardar la respuesta del bot en el historial.
        await saveConversationMessage({ id: nanoid(), role: "assistant", content: confirmMsg, timestamp: new Date().toISOString(), phoneNumber: userPhoneNumber, configId: config.id })
        appendToHistory(userPhoneNumber, { role: 'bot', text: confirmMsg, timestamp: Date.now() }).catch(() => {})
      } catch (err) {
        console.error("[WHATSAPP] Error creando sesión desde oferta:", err)
      }
      await updateWhatsAppStats(config.id, { messagesReceived: 1 })
      return
    }

    const conversationPaused = await isConversationPaused(config.id, userPhoneNumber)
    if (conversationPaused) {

      await updateWhatsAppStats(config.id, { messagesReceived: 1 })
      // Guardar el mensaje aunque la IA esté pausada para mantener el historial
      await saveConversationMessage({
        id: nanoid(),
        role: "user",
        content: userMessage,
        timestamp: momentoDelPaciente(),
        phoneNumber: userPhoneNumber,
        configId: config.id,
      })
      return
    }

    // Los audios ya se guardaron arriba, al transcribirlos, con el id del audio
    // para que el panel ofrezca el reproductor (14/9/2026). Si se guardaran otra
    // vez acá quedarían dos burbujas por cada nota de voz.
    if (userMessage && !mensajeGuardadoComoAudio) {
      await saveConversationMessage({
        id: nanoid(),
        role: "user",
        content: userMessage,
        timestamp: momentoDelPaciente(),
        phoneNumber: userPhoneNumber,
        configId: config.id,
      })

      // Guardar en historial conversacional (fire-and-forget, no bloquea el flujo)
      appendToHistory(userPhoneNumber, { role: 'user', text: userMessage, timestamp: Date.now() }).catch(() => {})
    }

    if (message.type === "button" && message.button) {
      /**
       * Qué botón tocó el paciente (19/11/2026).
       *
       * Acá había dos líneas con `includes`:
       *
       *     isCancellationButton = texto.includes("cancelar")
       *     isConfirmButton      = !isCancellationButton && texto.includes("confirmar")
       *
       * Tenían dos problemas. Una etiqueta que NIEGA la acción se leía al
       * derecho —"No cancelar" contiene "cancelar"— y una que no usa esas dos
       * palabras no se reconocía: con "Asistiré" / "No Asistiré", los dos
       * toques se iban al motor conversacional y el turno no se confirmaba
       * nunca, sin ningún error a la vista.
       *
       * Ahora la decisión la toma `accionDelBoton`, que ya ruteaba los botones
       * de los recordatorios con Flows: payload primero, etiqueta exacta
       * después y, recién al final, aproximación mirando las negaciones antes
       * que las afirmaciones. Una sola función para la misma pregunta.
       */
      const accionDelBotonTocado = accionDelBoton(message.button)
      const isCancellationButton = accionDelBotonTocado === "cancelar"
      const isConfirmButton = accionDelBotonTocado === "confirmar"

      // IMPORTANTE: Limpiar el assistantId del thread para volver al asistente principal
      // Esto es necesario porque las respuestas de botón vienen de templates externos (recordatorios)
      // y no deben ser procesadas por asistentes especializados (ej: agendamiento)
      await clearThreadAssistantId(userPhoneNumber, config.id)

      // Si es cancelación, intentar respuesta directa primero
      if (isCancellationButton) {
        // El turno del mensaje tocado, no el último del teléfono.
        const chatbotData = await turnoDelMensajeTocado(message, userPhoneNumber, config)
        
        if (chatbotData) {
          
          // Setear estado de flujo para esperar confirmacion
          await setFlowState(userPhoneNumber, config.id, {
            type: 'awaiting_cancel_confirmation',
            createdAt: new Date().toISOString(),
            turnoIndex: 0
          })
          
          // Construir y enviar mensaje de doble confirmacion
          const ctx: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }
          
          const doubleConfirmMsg = buildCancelDoubleConfirmMessage(chatbotData, 0)
          const sent = await sendDirectResponse(ctx, doubleConfirmMsg, "cancel_flow", CANCEL_CONFIRM_BUTTONS)
          
          if (sent) {
            return // Salir, no pasar a OpenAI
          } else {
            await clearFlowState(userPhoneNumber, config.id)
          }
        }
        
        // Fallback: Crear mensaje para el chatbot con la solicitud de cancelación
        userMessage = `El paciente presionó el botón "${originalMessage}" solicitando cancelar su turno.

[SOLICITUD_CANCELACION]
Accion: El paciente ha presionado el botón de cancelaci��n
Boton_Texto: ${message.button.text}
Boton_Payload: ${message.button.payload}
Timestamp: ${new Date().toISOString()}
[/SOLICITUD_CANCELACION]

IMPORTANTE: El turno NO ha sido cancelado todavía. Busca en el historial de la conversación la información del turno que fue enviada previamente en un bloque [SISTEMA_PLANTILLA] para proporcionar los detalles específicos del turno. Pregunta al paciente si está seguro de querer cancelar, mostrando los detalles del turno.`
        
        // Continuar con el flujo normal del chatbot (no hacer nada más aquí)
      } else if (isConfirmButton) {
        // Confirmación de turno vía botón de template: usar el mismo contrato
        // probado (confirmarTurnoEnProxy: Cliente_Id + Action="confirmar_turno"
        // + fecha + paciente_datos.dni) que ya funciona en el flujo de menú,
        // en vez del payload genérico "template_response" que varios proxies
        // externos no reconocen (diagnosticado 2026-08-13 y 2026-08-18:
        // "Faltan parámetros obligatorios." / "Acción no reconocida." — el
        // proxy nunca llegaba a confirmar nada, y el paciente siempre recibía
        // el mensaje de error genérico).
        //
        // Nota: cuando el recordatorio agrupa varios turnos del mismo día
        // (ej: "confirmacion_4_turno"), confirmar con fecha+dni del turno[0]
        // alcanza — el proxy ya confirma todos los turnos de esa fecha juntos
        // (mismo comportamiento que usa el flujo de menú, ver línea ~628).
        const ctxConfirmBtn: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }

        const chatbotDataConfirmBtn = await turnoDelMensajeTocado(message, userPhoneNumber, config)
        // Motivo del fallo, para poder distinguir más abajo "el turno ya no está
        // agendado" de una falla técnica. Si no hubo contexto guardado ni siquiera
        // se llamó al proxy, así que queda como falla técnica.
        let motivoFalloBtn: MotivoFalloConfirmacion = "falla_tecnica"

        if (chatbotDataConfirmBtn) {
          const resultadoConfirmBtn = await confirmarTurnoEnProxy(config, chatbotDataConfirmBtn, 0, userPhoneNumber)
          motivoFalloBtn = resultadoConfirmBtn.motivo ?? "falla_tecnica"

          if (resultadoConfirmBtn.exito) {
            const confirmMsgBtn = buildConfirmationMessage(chatbotDataConfirmBtn, 0)
            const sentConfirmBtn = await sendDirectResponse(ctxConfirmBtn, confirmMsgBtn, "button_confirm_direct")

            if (sentConfirmBtn) {
              // Marcar como confirmados el turno[0] y todos los de la misma fecha
              // (igual que en el flujo de menú — el backend ya los confirmó juntos)
              const fechaConfirmadaBtn = chatbotDataConfirmBtn.turnos?.[0]?.fecha || (chatbotDataConfirmBtn.turnos?.[0] as any)?.Fecha
              const updatedTurnosBtn = (chatbotDataConfirmBtn.turnos || []).map((t: any, i: number) => {
                const tFecha = t.fecha || t.Fecha
                return (i === 0 || (fechaConfirmadaBtn && tFecha === fechaConfirmadaBtn))
                  ? { ...t, Estado: 'Confirmado', estado: 'Confirmado' }
                  : t
              })
              const menuAfterConfirmBtn = await returnPatientToMenu(userPhoneNumber, updatedTurnosBtn, 'just_confirmed')
              if (menuAfterConfirmBtn) await sendDirectResponse(ctxConfirmBtn, menuAfterConfirmBtn, "return_to_menu")
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return // Salir, no pasar a OpenAI
            }
          }
        }

        // ── ¿Ya lo había cancelado? (25/9/2026) ──────────────────────────
        //
        // Reportado: el paciente cancela desde el portal y después toca
        // "Confirmar asistencia" en el mismo mensaje del recordatorio —los
        // botones siguen tocables— y recibía "Hubo un problema al confirmar tu
        // turno, intentá de nuevo en unos momentos".
        //
        // Ese mensaje es el de `falla_tecnica`, que es el valor inicial de
        // `motivoFalloBtn` y queda así cuando NO hay contexto guardado: al
        // cancelar se borra, así que el proxy ni siquiera se consulta. O sea
        // que "no tengo el contexto" y "falló el sistema" terminaban en la
        // misma respuesta, y encima en la peor de las dos: por más que
        // reintente, el turno no va a volver.
        //
        // El rastro de la cancelación permite decir lo que pasó de verdad.
        if (!chatbotDataConfirmBtn) {
          const cancelado = await cancelacionReciente(config.id, userPhoneNumber)
          if (cancelado) {
            await sendDirectResponse(
              ctxConfirmBtn,
              mensajeYaCancelado(cancelado),
              "button_confirm_ya_cancelado",
            )
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
        }

        // No había contexto guardado o el proxy falló: avisar al paciente en vez
        // de dejar la solicitud colgada o pasarla a OpenAI (que no tiene forma
        // de confirmar nada realmente). Si el turno ya no figura agendado, se le
        // dice eso — pedirle que reintente sería mandarlo a un callejón sin salida.
        await sendDirectResponse(
          ctxConfirmBtn,
          mensajeFalloConfirmacion(motivoFalloBtn, telefonoParaMensajes(config)),
          motivoFalloBtn === "turno_no_encontrado"
            ? "button_confirm_turno_no_encontrado"
            : "button_confirm_proxy_default_error"
        )
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return
      } else {
        // Para reprogramación (y cualquier otro botón no reconocido), mantener
        // el flujo actual al proxy — no tenemos confirmado cuál es el contrato
        // correcto para esa acción en los proxies externos.
        let proxyResponse = null
      try {
        const proxyPayload = {
          action: "template_response",
          Cliente_Id: config.cliente_id,
          Phone_Number_Id: value.metadata.phone_number_id,
          ...value, // Enviar toda la estructura de WhatsApp
        }

        const response = await fetchWithRetry(
          `${config.proxy}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(proxyPayload),
          },
          TIMEOUTS.PROXY_TIMEOUT,
          {
            maxRetries: 3,
            initialDelayMs: 3000,
            maxDelayMs: 15000,
            backoffMultiplier: 2,
          },
        )

        if (response.ok) {
          const responseText = await response.text()

          // Parsear la respuesta del proxy para enviarla a OpenAI
          try {
            proxyResponse = JSON.parse(responseText)
          } catch (parseError) {
            console.error(`[WHATSAPP] Error al parsear respuesta del proxy:`, parseError)
            proxyResponse = { success: false, error: "PARSE_ERROR", raw: responseText }
          }
        } else {
          const errorText = await response.text()
          console.error(`[WHATSAPP] Error del proxy: ${response.status} - ${errorText}`)
          proxyResponse = { success: false, error: "PROXY_ERROR", status: response.status, message: errorText }
        }
      } catch (error) {
        console.error(`[WHATSAPP] Error al enviar respuesta de botón al proxy:`, error)
        proxyResponse = { success: false, error: "NETWORK_ERROR", message: (error as Error).message }
      }

      // Modificar el mensaje para incluir la respuesta del proxy de forma más específica
      if (proxyResponse) {

        if (proxyResponse.success) {
          // Si el proxy responde exitosamente
          if (proxyResponse.action_type) {
            const templateSentAt = config.cliente_id
              ? await getTemplateSentTime(config.cliente_id, userPhoneNumber)
              : null

            // Usar la información específica del proxy para crear el mensaje
            switch (proxyResponse.action_type) {
              case "confirmacion_turno":
                if (config.cliente_id) {
                  await trackAppointmentEvent({
                    clienteId: config.cliente_id,
                    phoneNumber: userPhoneNumber,
                    eventType: "confirmed",
                    timestamp: new Date().toISOString(),
                    templateSentAt: templateSentAt || undefined,
                    metadata: { proxyResponse },
                  })
                }

                // Intentar respuesta directa con datos del contexto guardado
                const chatbotDataConfirm = await getAppointmentContext(userPhoneNumber, config.id)
                // Marcar el turno como confirmado para no volver a ofrecer "Confirmar asistencia"
                await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(chatbotDataConfirm))
                if (chatbotDataConfirm) {
                  
                  const ctxConfirm: DirectResponseContext = {
                    phoneNumberId: value.metadata.phone_number_id,
                    accessToken: config.accessToken,
                    userPhoneNumber,
                    configId: config.id,
                    clienteId: config.cliente_id,
                  }
                  
                  const confirmMsg = buildConfirmationMessage(chatbotDataConfirm, 0)
                  const sentConfirm = await sendDirectResponse(ctxConfirm, confirmMsg)

                  if (sentConfirm) {
                    // Marcar turno como confirmado y volver al menú si hay estado activo
                    const updatedTurnosTemplate = (chatbotDataConfirm.turnos || []).map((t: any, i: number) =>
                      i === 0 ? { ...t, Estado: 'Confirmado', estado: 'Confirmado' } : t
                    )
                    const menuAfterTemplate = await returnPatientToMenu(userPhoneNumber, updatedTurnosTemplate, 'just_confirmed')
                    if (menuAfterTemplate) await sendDirectResponse(ctxConfirm, menuAfterTemplate, "return_to_menu")

                    return // Salir, no pasar a OpenAI
                  }
                }

                // Fallback a OpenAI
                userMessage = `El paciente confirmó su turno presionando "${originalMessage}".

[CONFIRMACION_TURNO_EXITOSA]
Accion: Confirmación de turno
Estado: ${proxyResponse.status}
Mensaje: ${proxyResponse.message}
Instrucciones: ${proxyResponse.next_steps}
Timestamp: ${proxyResponse.timestamp}
[/CONFIRMACION_TURNO_EXITOSA]

IMPORTANTE: Busca en el historial de la conversación la información del turno que fue enviada previamente en un bloque [SISTEMA_PLANTILLA] para proporcionar los detalles específicos del turno confirmado (fecha, hora, profesional, lugar).`
                break

      case "cancelacion_turno":
        if (config.cliente_id) {
          await trackAppointmentEvent({
            clienteId: config.cliente_id,
            phoneNumber: userPhoneNumber,
            eventType: "cancelled",
            timestamp: new Date().toISOString(),
            templateSentAt: templateSentAt || undefined,
            metadata: { proxyResponse },
          })
          
          // Marcar que hay una cancelación pendiente de reagendar, con el
          // detalle del turno para el comentario de `set_turno` (26/10/2026).
          await markPendingReschedule(config.cliente_id, userPhoneNumber, {
            turnoCancelado: await snapshotDelTurnoCancelado(userPhoneNumber, config.id),
            origen: "whatsapp",
          })

        }

                userMessage = `El paciente canceló su turno presionando "${originalMessage}".

[CANCELACION_TURNO_EXITOSA]
Accion: Cancelación de turno
Estado: ${proxyResponse.status}
Mensaje: ${proxyResponse.message}
Instrucciones: ${proxyResponse.next_steps}
Timestamp: ${proxyResponse.timestamp}
[/CANCELACION_TURNO_EXITOSA]

IMPORTANTE: Busca en el historial de la conversación la información del turno que fue enviada previamente en un bloque [SISTEMA_PLANTILLA] para proporcionar los detalles específicos del turno cancelado.`
                break

              case "reprogramacion_turno":
                if (config.cliente_id) {
                  await trackAppointmentEvent({
                    clienteId: config.cliente_id,
                    phoneNumber: userPhoneNumber,
                    eventType: "rescheduled",
                    timestamp: new Date().toISOString(),
                    templateSentAt: templateSentAt || undefined,
                    metadata: { proxyResponse },
                  })

                }

                userMessage = `El paciente solicitó reprogramar su turno presionando "${originalMessage}".

[REPROGRAMACION_TURNO_SOLICITADA]
Accion: Reprogramación de turno
Estado: ${proxyResponse.status}
Mensaje: ${proxyResponse.message}
Instrucciones: ${proxyResponse.next_steps}
Timestamp: ${proxyResponse.timestamp}
[/REPROGRAMACION_TURNO_SOLICITADA]

IMPORTANTE: Busca en el historial de la conversación la información del turno que fue enviada previamente en un bloque [SISTEMA_PLANTILLA] para proporcionar los detalles específicos del turno a reprogramar.`
                break

              default:
                userMessage = `El paciente respondió "${originalMessage}" a una plantilla.

[RESPUESTA_BOTON_PROCESADA]
Accion: ${proxyResponse.action_type}
Estado: ${proxyResponse.status || "procesado"}
Mensaje: ${proxyResponse.message || "Respuesta procesada exitosamente"}
Instrucciones: ${proxyResponse.next_steps || "Continuar con la conversación normal"}
Timestamp: ${proxyResponse.timestamp || new Date().toISOString()}
[/RESPUESTA_BOTON_PROCESADA]

Responde de manera apropiada según la acción realizada.`
            }
          } else {
            // Si success es true pero no hay action_type específico
            // La MISMA pregunta que arriba, que acá estaba contestada por
            // tercera vez con `includes` (19/11/2026). Con "No Asistiré"
            // devolvía "respuesta_generica", así que el evento quedaba mal
            // clasificado en las estadísticas aunque el turno se cancelara
            // bien. Una sola función para los tres lugares.
            const accionDelTexto = accionDelBoton({ text: originalMessage })
            const accionDetectada =
              accionDelTexto === "confirmar"
                ? "confirmacion"
                : accionDelTexto === "cancelar"
                  ? "cancelacion"
                  : accionDelTexto === "reagendar"
                    ? "reprogramacion"
                    : "respuesta_generica"

            if (config.cliente_id) {
              const templateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)

              let eventType: "confirmed" | "cancelled" | "rescheduled"
              if (accionDetectada === "confirmacion") {
                eventType = "confirmed"
              } else if (accionDetectada === "cancelacion") {
                eventType = "cancelled"
                // Marcar que hay una cancelación pendiente de reagendar, con el
                // detalle del turno para el comentario de `set_turno`.
                await markPendingReschedule(config.cliente_id, userPhoneNumber, {
                  turnoCancelado: await snapshotDelTurnoCancelado(userPhoneNumber, config.id),
                  origen: "whatsapp",
                })
              } else {
                eventType = "rescheduled"
              }

              try {
                await trackAppointmentEvent({
                  clienteId: config.cliente_id,
                  phoneNumber: userPhoneNumber,
                  eventType: eventType,
                  timestamp: new Date().toISOString(),
                  templateSentAt: templateSentAt || undefined,
                  metadata: {
                    source: "proxy_simple_response",
                    buttonText: originalMessage,
                    proxyResponse,
                  },
                })
                
                // Si es confirmación, intentar respuesta directa si el flag está activo
                if (eventType === "confirmed") {
                  const confirmFlags = await getEffectiveFeatureFlags(config.id)
                  const confirmLogger = createConversationLogger(userPhoneNumber, config.id, "awaiting_confirmation")

                  // Marcar el turno como confirmado para no volver a ofrecer "Confirmar asistencia"
                  const chatbotDataForMark = await getAppointmentContext(userPhoneNumber, config.id)
                  await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(chatbotDataForMark))

                  if (confirmFlags.directConfirmation) {
                    const chatbotDataSimple = await getAppointmentContext(userPhoneNumber, config.id)
                    if (chatbotDataSimple) {
                      confirmLogger.info("Usando respuesta directa para confirmacion (sin action_type)")
                      const ctxSimple: DirectResponseContext = {
                        phoneNumberId: value.metadata.phone_number_id,
                        accessToken: config.accessToken,
                        userPhoneNumber,
                        configId: config.id,
                        clienteId: config.cliente_id,
                      }
                      const confirmMsgSimple = buildConfirmationMessage(chatbotDataSimple, 0)
                      const sentSimple = await sendDirectResponse(ctxSimple, confirmMsgSimple, "awaiting_confirmation")
                      if (sentSimple) {
                        confirmLogger.info("Confirmacion enviada directamente, saliendo de OpenAI")
                        // Marcar turno como confirmado y volver al menú si hay estado activo
                        const updatedTurnosSimple = (chatbotDataSimple.turnos || []).map((t: any, i: number) =>
                          i === 0 ? { ...t, Estado: 'Confirmado', estado: 'Confirmado' } : t
                        )
                        const menuAfterSimple = await returnPatientToMenu(userPhoneNumber, updatedTurnosSimple, 'just_confirmed')
                        if (menuAfterSimple) await sendDirectResponse(ctxSimple, menuAfterSimple, "return_to_menu")
                        return
                      }
                    } else {
                      // No hay Chatbot_Data — usar info del template tracking para
                      // responder directamente sin nombre del paciente (evita usar
                      // el apellido del médico como nombre del paciente).
                      const trackingData = await getTemplateTrackingData(config.cliente_id, userPhoneNumber)
                      if (trackingData?.appointmentInfo) {
                        confirmLogger.info("Sin chatbotData — usando appointmentInfo del template tracking para respuesta directa")
                        const ctxNoData: DirectResponseContext = {
                          phoneNumberId: value.metadata.phone_number_id,
                          accessToken: config.accessToken,
                          userPhoneNumber,
                          configId: config.id,
                          clienteId: config.cliente_id,
                        }
                        const msgNoData = buildConfirmationMessageNoName(trackingData.appointmentInfo)
                        const sentNoData = await sendDirectResponse(ctxNoData, msgNoData, "awaiting_confirmation_no_chatbot_data")
                        if (sentNoData) {
                          confirmLogger.info("Confirmacion enviada directamente (sin chatbotData)")
                          return
                        }
                      }
                      confirmLogger.warn("directConfirmation ON pero no hay chatbotData ni trackingData, pasando a OpenAI")
                    }
                  } else {
                    confirmLogger.info("directConfirmation flag OFF, pasando a OpenAI")
                  }
                }
              } catch (trackError) {
                console.error(`[WHATSAPP] Error al registrar evento de estadísticas:`, trackError)
              }
            }

            userMessage = `El paciente respondió "${originalMessage}" a una plantilla.

[RESPUESTA_BOTON_PROCESADA]
Accion: ${accionDetectada}
Estado: procesado
Mensaje: Respuesta "${originalMessage}" procesada exitosamente por el proxy
Instrucciones: Seguir las reglas específicas del system prompt para respuestas de tipo "${accionDetectada}"
Timestamp: ${new Date().toISOString()}
[/RESPUESTA_BOTON_PROCESADA]

IMPORTANTE: Si es una confirmación o cancelación, busca en el historial de la conversación la información del turno que fue enviada previamente en un bloque [SISTEMA_PLANTILLA] para proporcionar los detalles específicos del turno.`
          }
        } else {
          // Si hay error en el proxy, manejar casos específicos
          const errorType = proxyResponse.error
          const userAction = proxyResponse.user_action || originalMessage

          if (errorType === "NOT_FOUND") {
            const notFoundLogger = createConversationLogger(userPhoneNumber, config.id, "not_found")
            notFoundLogger.warn("Error NOT_FOUND detectado, enviando mensaje directo sin OpenAI")

            // Intentar usar el contexto del turno para un mensaje más específico
            const chatbotDataNotFound = await getAppointmentContext(userPhoneNumber, config.id)
            const isConfirmButton = isCancellationButton === false && originalMessage === "Confirmar"

            let notFoundMessage: string
            if (chatbotDataNotFound && isConfirmButton) {
              notFoundLogger.info("Turno ya cancelado, usando mensaje especifico")
              notFoundMessage = buildAlreadyCancelledMessage(chatbotDataNotFound, 0)
            } else {
              notFoundMessage =
                "Lo siento, esta acción ya no está disponible. Es posible que el turno ya haya sido procesado o que la solicitud haya expirado. Si necesitas ayuda, por favor escribime tu consulta."
            }

            try {
              await saveConversationMessage({
                id: nanoid(),
                role: "assistant",
                content: notFoundMessage,
                timestamp: new Date().toISOString(),
                phoneNumber: userPhoneNumber,
                configId: config.id,
                messageType: "error",
              })
            } catch (saveError) {
              notFoundLogger.error("Error guardando mensaje de error", saveError as Error)
            }

            try {
              await sendWhatsAppMessage(
                value.metadata.phone_number_id,
                config.accessToken,
                userPhoneNumber,
                notFoundMessage,
              )
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              notFoundLogger.info("Mensaje NOT_FOUND enviado exitosamente")
              return
            } catch (sendError) {
              notFoundLogger.error("Error al enviar mensaje NOT_FOUND", sendError as Error)
            }
          }

          // Tratar ALREADY_CONFIRMED como éxito aunque venga con success: false
          let templateSentAt: string | null | undefined = undefined
          if (config.cliente_id) {
            templateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)
          }

          if (errorType === "ALREADY_CONFIRMED") {

            if (config.cliente_id) {
              await trackAppointmentEvent({
                clienteId: config.cliente_id,
                phoneNumber: userPhoneNumber,
                eventType: "confirmed",
                timestamp: new Date().toISOString(),
                templateSentAt: templateSentAt || undefined,
                metadata: { proxyResponse },
              })
            }
            // El turno ya estaba confirmado: marcarlo para no volver a ofrecer "Confirmar asistencia"
            const chatbotDataAlreadyConfirmed = await getAppointmentContext(userPhoneNumber, config.id)
            await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(chatbotDataAlreadyConfirmed))
          }

          switch (errorType) {
            case "CANNOT_CANCEL":
              userMessage = `El paciente intentó cancelar su turno presionando "${userAction}" pero no es posible.

[ERROR_ESTADO_TURNO]
Accion_Solicitada: Cancelación
Error: ${errorType}
Mensaje: ${proxyResponse.message || "No se puede cancelar un turno que ya fue confirmado"}
Razon: El turno ya fue confirmado y no puede ser cancelado por este medio
Solucion_Sugerida: Contactar directamente con la clínica
[/ERROR_ESTADO_TURNO]

Explica que no se puede cancelar un turno ya confirmado y que debe contactar a la clínica si cometió un error.`
              break

            case "CANNOT_CONFIRM":
              userMessage = `El paciente intentó confirmar su turno presionando "${userAction}" pero no es posible.

[ERROR_ESTADO_TURNO]
Accion_Solicitada: Confirmación
Error: ${errorType}
Mensaje: ${proxyResponse.message || "No se puede confirmar un turno que ya fue cancelado"}
Razon: El turno ya fue cancelado y no puede ser confirmado por este medio
Solucion_Sugerida: Contactar directamente con la clínica
[/ERROR_ESTADO_TURNO]

Explica que no se puede confirmar un turno ya cancelado y que debe contactar a la clínica si cometió un error.`
              break

            case "TURNO_EXPIRED":
              userMessage = `El paciente intentó gestionar su turno presionando "${userAction}" pero el turno ya expiró.

[ERROR_ESTADO_TURNO]
Accion_Solicitada: ${userAction}
Error: ${errorType}
Mensaje: ${proxyResponse.message || "El turno ya expiró"}
Razon: El turno ya pasó la fecha/hora programada
Solucion_Sugerida: Contactar directamente con la clínica para reagendar
[/ERROR_ESTADO_TURNO]

Explica que el turno ya expiró y que debe contactar a la clínica para reagendar.`
              break

            case "ALREADY_CONFIRMED":
              // Tratar como éxito - el turno ya estaba confirmado
              if (config.cliente_id) {
                await trackAppointmentEvent({
                  clienteId: config.cliente_id,
                  phoneNumber: userPhoneNumber,
                  eventType: "confirmed",
                  timestamp: new Date().toISOString(),
                  templateSentAt: templateSentAt || undefined,
                  metadata: { proxyResponse },
                })
              }

              userMessage = `El paciente presionó "${originalMessage}" para confirmar su turno.

[CONFIRMACION_TURNO_EXITOSA]
Accion: Confirmación de turno
Estado: ALREADY_CONFIRMED
Mensaje: El turno ya estaba confirmado previamente
Instrucciones: El turno ya se encuentra confirmado en el sistema
Timestamp: ${new Date().toISOString()}
[/CONFIRMACION_TURNO_EXITOSA]

IMPORTANTE: Busca en el historial de la conversación la información del turno que fue enviada previamente en un bloque [SISTEMA_PLANTILLA] para proporcionar los detalles específicos del turno confirmado (fecha, hora, profesional, lugar). Informa al paciente que su turno ya estaba confirmado en el sistema.`
              break

            default:
              // Si es botón de confirmación, evitar pasar a OpenAI (genera mensajes de error con datos
              // de clínica que confunden al paciente). Enviar error directo y retornar.
              if (!isCancellationButton) {
                console.error("[PROXY] Fallo de proxy no manejado para botón de confirmación", {
                  errorType,
                  proxyResponse,
                })
                const errorCtxDefault: DirectResponseContext = {
                  phoneNumberId: value.metadata.phone_number_id,
                  accessToken: config.accessToken,
                  userPhoneNumber,
                  configId: config.id,
                  clienteId: config.cliente_id,
                }
                await sendDirectResponse(
                  errorCtxDefault,
                  "No pudimos procesar tu confirmación en este momento. Por favor, intentá de nuevo en unos minutos.",
                  "button_confirm_proxy_default_error"
                )
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
              // Error genérico para otros botones — pasar a OpenAI con contexto
              userMessage = `El paciente presionó "${originalMessage}" pero hubo un error en el procesamiento.

[ERROR_PROCESAMIENTO_BOTON]
Accion: ${originalMessage}
Estado: Error
Error: ${JSON.stringify(proxyResponse)}
[/ERROR_PROCESAMIENTO_BOTON]

Informa que hubo un problema técnico y ofrece alternativas de contacto.`
          }
        }
      }
      } // Cierre del else (flujo proxy para confirmación/reprogramación)
    }

    // Comandos especiales
    if (userMessage.toLowerCase() === "tree reset") {
      try {
        // 1. Resetear el thread de OpenAI
        await resetThreadForUser(userPhoneNumber, config.id)

        // 2. Limpiar TODOS los estados de conversación en Redis
        const clearResult = await clearAllConversationStates(userPhoneNumber, config.id)
        if (clearResult.errors.length > 0) {
          console.warn(`[WHATSAPP] Errores al limpiar estados: ${clearResult.errors.join(', ')}`)
        }

        // Enviar mensaje de confirmación
        await sendWhatsAppMessage(
          value.metadata.phone_number_id,
          config.accessToken,
          userPhoneNumber,
          "✅ Conversación reiniciada exitosamente.",
        )

        // Actualizar estadísticas - mensaje procesado
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })

        return // Importante: salir de la función después de procesar el reset
      } catch (error) {
        console.error("[WHATSAPP] Error al resetear conversación:", error)

        const errorMessage = "❌ No se pudo reiniciar la conversación. Por favor, intenta de nuevo."

        try {
          await saveConversationMessage({
            id: nanoid(),
            role: "assistant",
            content: errorMessage,
            timestamp: new Date().toISOString(),
            phoneNumber: userPhoneNumber,
            configId: config.id,
            messageType: "error",
          })
        } catch (saveError) {
          console.error(`[WHATSAPP] Error guardando mensaje de error de reset:`, saveError)
        }
        // </CHANGE>

        await sendWhatsAppMessage(value.metadata.phone_number_id, config.accessToken, userPhoneNumber, errorMessage)

        // Actualizar estadísticas - error
        await updateWhatsAppStats(config.id, { errors: 1 })

        return // Salir de la función después de manejar el error
      }
    }

    // ============================================================================
    // INTERCEPTAR DNI (Sprint 5: Extracción y Validación de DNI)
    // Si hay un estado awaiting_dni activo, validar directamente sin OpenAI
    // ============================================================================
    if (message.type === "text" || message.type === "button" || message.type === "interactive") {
      const dniFlags = await getEffectiveFeatureFlags(config.id)
      if (dniFlags.directDNIExtraction) {
        const dniResult = await handleDNIIfAwaiting(userMessage, userPhoneNumber, config.id)
        if (dniResult.handled) {
          const dniLogger = createConversationLogger(userPhoneNumber, config.id, "awaiting_dni")
          const dniCtx: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }

          if (dniResult.type === "invalid_dni") {
            // DNI inválido: responder con mensaje de error y esperar nuevo intento
            dniLogger.warn("DNI invalido interceptado, enviando mensaje de error", {
              attemptsLeft: dniResult.attemptsLeft,
            })
            await sendDirectResponse(dniCtx, dniResult.errorMessage, "awaiting_dni")
            return
          }

          if (dniResult.type === "valid_dni") {
            // DNI válido: loguear y dejar continuar a OpenAI con el DNI ya extraído
            // Inyectamos el DNI normalizado en el mensaje para que OpenAI lo procese correctamente
            dniLogger.info("DNI valido extraido por backend, pasando a OpenAI con DNI normalizado", {
              dni: dniResult.dni,
            })
            // Reemplazar el mensaje original por el DNI normalizado para que OpenAI no tenga que extraerlo
            userMessage = dniResult.dni
            // Continuar a OpenAI con el DNI limpio
          }
        }
      }
    }

    // ============================================================================
    // SPRINT 15: INTERCEPTAR RESPUESTAS RECIPROCAS A DESPEDIDAS (SILENCIO)
    // Detecta "Igualmente", "Vos también", etc. después de una despedida del bot
    // En estos casos NO respondemos nada - silencio total
    // IMPORTANTE: Ejecutar PRIMERO porque si el usuario solo dice "igualmente"
    // no queremos iniciar ningún flujo
    // ============================================================================
    if (message.type === "text" || message.type === "button" || message.type === "interactive") {
      const reciprocalFlags = await getEffectiveFeatureFlags(config.id)

      // No silenciar si el paciente está en medio de un flujo activo.
      // (Refactor Paso 2: cálculo centralizado — ver lib/conversation-state/active-flow.ts.
      // No incluye pendingFlowState, igual que antes del refactor.)
      const reciprocalFlow = await resolveActiveFlow(userPhoneNumber, config.id)
      const reciprocalActiveFlow =
        reciprocalFlow.detection || reciprocalFlow.existing || reciprocalFlow.newPatient ||
        reciprocalFlow.reschedule || reciprocalFlow.booking

      if (reciprocalFlags.reciprocalFarewellSilence && !reciprocalActiveFlow) {
        const reciprocalResult = await detectReciprocalFarewellPreFlow(
          userMessage,
          userPhoneNumber,
          config.id
        )
        
        if (reciprocalResult.shouldSilence) {

          // Verificar si hay un recordatorio pendiente de respuesta.
          // Si el paciente todavía no confirmó ni canceló su turno, NO silenciar:
          // el Sprint 14 debe tener la oportunidad de pedir la confirmación explícita.
          let hasPendingReminder = false
          if (config.cliente_id) {
            const templateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)
            hasPendingReminder = templateSentAt !== null
          }

          if (!hasPendingReminder) {
            // Trackear evento para analytics
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            // NO enviar ninguna respuesta - silencio total
            return
          }
          // Si hay reminder pendiente → caer al Sprint 14 para pedir confirmación
          console.info("[SPRINT-15] Reminder pendiente detectado, omitiendo silencio para obtener confirmación del turno")
        }
      }
    }

    // ============================================================================
    // ROUTER DE INTENCIÓN (PILOTO) — oferta/seguimiento post-template de clínica.
    // Con el flag intentRouterClinicaOffer ON, el router de intención maneja estos
    // estados (clasificación LLM + acciones cerradas). Con el flag OFF, se salta y
    // corre el interceptor de regex de abajo (comportamiento actual, sin cambios).
    // ============================================================================
    let clinicaRouterOn = false
    if ((message.type === "text" || message.type === "button" || message.type === "interactive") && config.cliente_id) {
      const _clinicaFlags = await getEffectiveFeatureFlags(config.id)
      // El master flag intentRouterFull implica el router de la oferta de clínica.
      clinicaRouterOn = _clinicaFlags.intentRouterClinicaOffer === true || _clinicaFlags.intentRouterFull === true
      if (clinicaRouterOn) {
        const decision = await resolveState(userMessage, {
          phone: userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
          escalationPhone: telefonoParaMensajes(config),
        })
        if (decision) {
          const eff = decision.effect
          if (eff.type === 'send_and_return') {
            const routerCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }
            // 22/9/2026: esto mandaba con sendWhatsAppInteractive() directo.
            // Hacía lo mismo que sendDirectResponse salvo tres cosas que no son
            // menores y que se perdían sólo en esta rama:
            //
            //  - la presentación como asistente de IA (el embudo del 17/9),
            //  - saveStepButtons/saveStepPrompt, que es lo que permite detectar
            //    que el paciente eligió una opción que no le ofrecimos en vez
            //    de reiniciar la conversación (caso Marta, 14/9),
            //  - la etiqueta propia del menú.
            //
            // El fallback a texto plano que tenía ya está adentro de
            // sendDirectResponse, así que no se pierde nada.
            await sendDirectResponse(routerCtx, eff.message, "router_clinica", eff.buttons)
            return
          }
          /**
           * `init_booking` — el paciente aceptó buscar un turno nuevo (15/10/2026).
           *
           * ── El efecto que no hacía nada ──────────────────────────────────
           *
           * Acá sólo había un comentario que decía "dejamos caer al pipeline
           * normal". Pero caer al pipeline con el mensaje "1" y sin contexto
           * no inicia ninguna reserva: el pipeline no encuentra flujo activo
           * ni `appointmentContext` —el handler del template de la clínica lo
           * borra a propósito, ver "Siempre limpiar el contexto" más abajo— y
           * arranca `initializePatientDetection`, que manda el menú de
           * bienvenida.
           *
           * Caso Maximo Suppes (tel. 2923448224, 15/10/2026 08:44): la clínica
           * le canceló el turno, el bot le ofreció buscar otro, tocó "Sí,
           * quiero turno" y recibió "¡bienvenido de nuevo!" con el menú de
           * siempre. El router había hecho todo bien —`aceptar_nuevo_turno`,
           * confianza 1—; del otro lado no había nadie escuchando.
           *
           * ── Por qué esto, y no un mensaje propio ─────────────────────────
           *
           * Porque `initializeExistingPatientFlow` ya sabe todo lo que hay que
           * decirle: si la obra social no permite turnos online lo dice, y si
           * el paciente llegó al máximo de turnos activos también —y ESE era
           * el caso de Maximo, que tenía `limite_turnos.alcanzado: true`—. Un
           * mensaje escrito acá sería una segunda respuesta a la misma
           * pregunta, y la que se quedaría vieja.
           *
           * Se busca por teléfono con `useCache: false`. `get_paciente` ya está
           * en `NO_CACHE_ACTIONS`, así que es redundante hoy — se deja explícito
           * porque acá importa más que en otros lados: el turno se acaba de
           * cancelar y una foto de hace cinco minutos diría que el límite sigue
           * alcanzado cuando ya se liberó.
           *
           * Si no se lo puede identificar, o el flujo no contesta, se cae al
           * pipeline como antes. No es la mejor respuesta, pero es una: el
           * menú al menos le pide el DNI. Lo que no puede pasar es quedarse
           * mudo.
           */
          if (eff.type === 'init_booking') {
            const bookingCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }

            try {
              const ficha = await buscarPaciente(config.cliente_id, { telefono: userPhoneNumber }, false)
              const paciente = ficha.exito ? (ficha.datos as any) : null
              const dni = String(paciente?.Nrodoc || paciente?.dni || "").trim()

              if (paciente && dni) {
                const nombres = String(paciente.Nombres || paciente.nombres || "").trim()
                const apellido = String(paciente.Apellido || paciente.apellido || "").trim()
                const emailCrudo = String(paciente.Mail || paciente.mail || "").trim()
                const email = emailCrudo === "-" || emailCrudo === "NO USA" ? "" : emailCrudo

                // Igual que en "cancelar y solicitar uno nuevo": si queda un
                // estado de detección activo, la próxima selección de sede se
                // enruta a detección y se pierde la reserva a medio hacer.
                await clearPatientDetectionFlow(userPhoneNumber, config.id)

                const reserva = await initializeExistingPatientFlow(
                  userPhoneNumber,
                  String(paciente.Id || paciente.id || ""),
                  [nombres, apellido].filter(Boolean).join(" "),
                  dni,
                  email || undefined,
                  config.cliente_id,
                  {
                    patientFirstName: nombres || undefined,
                    patientLastName: apellido || undefined,
                    obraSocialId: String(paciente.Deudor_Id || "").trim() || undefined,
                    obraSocialNombre: String(paciente.Deudor_Nombre || "").trim() || undefined,
                  },
                  telefonoParaMensajes(config),
                  undefined,
                  'whatsapp',
                  config.permitirNuevoTurno,
                )

                if (reserva?.handled && reserva.message) {
                  await sendExistingPatientResult(bookingCtx, reserva, "router_clinica_init_booking")
                  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                  return
                }

                console.warn(
                  `[ROUTER_CLINICA] init_booking sin respuesta del flujo para ${userPhoneNumber} (handled: ${reserva?.handled}) — cae al pipeline`,
                )
              } else {
                console.warn(
                  `[ROUTER_CLINICA] init_booking sin ficha por teléfono para ${userPhoneNumber} — cae al pipeline`,
                )
              }
            } catch (error) {
              console.error("[ROUTER_CLINICA] init_booking falló, cae al pipeline:", error)
            }
          }

          // 'clear_state_and_passthrough' / 'noop' (y los fallos de arriba):
          // execute() ya limpió el estado → dejamos caer al pipeline normal (Sprint 9, etc.).
        }
      }
    }

    // ============================================================================
    // ROUTER PRIMARIO (Incremento 1) — con intentRouterFull ON y SIN flujo activo
    // ni contexto de clínica, el AI Dispatcher decide primero (router primario),
    // antes de la cascada de interceptores de regex de abajo.
    // ============================================================================
    // dispatcherAlreadyAttempted: evita la doble invocación del AI Dispatcher para
    // el mismo mensaje (Refactor Paso 1, 18/8/2026). Antes, si el router primario o
    // el de intercalada corrían acá y no resolvían nada (passthrough/continue_active_flow),
    // el mensaje caía por la cascada y, si tampoco se resolvía ahí, el bloque
    // "AI DISPATCHER (Sprint 60)" volvía a llamar a GPT-4o-mini con el MISMO mensaje
    // y contexto — una segunda consulta redundante en costo y latencia. Ahora, si el
    // dispatcher ya se consultó acá (haya resuelto o no), Sprint 60 no vuelve a llamarlo;
    // el "retiro controlado del fallback libre" (más abajo) sigue cubriendo la respuesta.
    let dispatcherAlreadyAttempted = false
    if (message.type === "text" && config.cliente_id) {
      const routerFlags = await getEffectiveFeatureFlags(config.id)
      const fullRouterOn = routerFlags.intentRouterFull === true
      if (fullRouterOn) {
        // Refactor Paso 2: cálculo centralizado (antes: Promise.all copiado a mano
        // acá y en otros puntos del archivo — ver lib/conversation-state/active-flow.ts
        // para la única fuente de verdad de "¿hay un flujo activo?").
        const [activeFlow, apptCtxCrudo] = await Promise.all([
          resolveActiveFlow(userPhoneNumber, config.id),
          getAppointmentContext(userPhoneNumber, config.id).catch(() => null),
        ])

        // CIRUGÍAS: completar el contexto ANTES de que decida cualquier capa.
        //
        // El payload del recordatorio llega con turnos_qx=[] aunque el paciente
        // tenga una cirugía programada, y acá el primero que responde gana: en el
        // caso María García (tel. 1133550488, 8/9/2026) contestó el NLU fallback,
        // mucho antes de que el mensaje llegara al dispatcher. Enriquecer más
        // abajo no serviría — hay que hacerlo antes de la primera bifurcación.
        //
        // Se persiste en Redis, así que todos los lectores posteriores (router
        // primario, Sprint 14/16/17, NLU fallback, dispatcher) lo ven sin volver
        // a consultar. `cirugias_verificadas` lo limita a UNA llamada por
        // contexto — no una por mensaje.
        const apptCtx =
          message.type === "text" && config.cliente_id && apptCtxCrudo && !apptCtxCrudo.cirugias_verificadas
            ? await enriquecerContextoConCirugias(userPhoneNumber, config, apptCtxCrudo).catch(() => apptCtxCrudo)
            : apptCtxCrudo
        const detActive = activeFlow.detection
        const tipoClinica = (apptCtx as any)?.tipo_mensaje
        const hasClinicaTemplate = tipoClinica === 'turno_cancelado_clinica' || tipoClinica === 'turno_confirmado_clinica'
        // Flujo "real" de conversación (booking/detección/reagendamiento), sin contar clínica.
        const hasRealFlow = activeFlow.hasRealFlow
        // El reagendamiento tiene su PROPIA selección de turno (texto libre incluido);
        // no lo interceptamos con el router de intercalada para no romperla.
        const hasInterjectionFlow = activeFlow.hasInterjectionFlow
        const hasClinicaContext = activeFlow.clinicaFollowup || hasClinicaTemplate
        const hasActiveFlow = hasRealFlow || hasClinicaContext

        if (!hasActiveFlow) {
          // Paso 5e (19/8/2026, caso Vicente, tel. 1139200357): "Si mucha gracias"
          // (respuesta a un template de recordatorio de turno) fue clasificado por el
          // AI Dispatcher genérico como respuesta_empatica (por el "gracias"), en vez
          // de confirmar la asistencia — un caso que SPRINT 14 (detectDirectConfirmationPreFlow,
          // más abajo en la cascada) ya sabía resolver desde el 9/7/2026 (fix de
          // "Siiii gracias"), con un clasificador propio afinado para el escenario
          // "dentro de ventana de template". Al activar intentRouterFull, el dispatcher
          // primario empezó a interceptar ACÁ primero y nunca le daba la oportunidad a
          // SPRINT 14 de correr. Mientras estemos dentro de esa ventana, dejamos pasar
          // el mensaje a la cascada de abajo (SPRINT 14 primero); si tampoco resuelve
          // nada ahí, el fallback de Sprint 60 más abajo sigue cubriendo la respuesta.
          const inTemplateWindow = routerFlags.directConfirmCancelDetection
            ? await isWithinTemplateWindow(config.cliente_id, userPhoneNumber)
            : false
          if (!inTemplateWindow) {
            // Incremento 1: sin flujo activo → dispatcher primario decide la intención.
            dispatcherAlreadyAttempted = true
            const handled = await runPrimaryDispatcherNoFlow(userPhoneNumber, userMessage, config, value)
            if (handled) return
          }
        } else if (hasInterjectionFlow && !hasClinicaContext && !isObviousStepInput(userMessage)) {
          // Incremento 2 (universal): cualquier texto que NO sea un input obvio del paso
          // pasa por el router → decide input válido vs consulta intercalada, y nunca deja
          // que el handler del paso rechace una pregunta.
          dispatcherAlreadyAttempted = true
          const handled = await runInterjectionInActiveFlow(userPhoneNumber, userMessage, config, value, detActive)
          if (handled) return
        } else if (hasClinicaTemplate && !hasRealFlow && !hasInterjectionFlow) {
          // 31/8/2026 — Template INFORMATIVO de la clínica recién recibido
          // (turno_confirmado_clinica / turno_cancelado_clinica) que el paciente
          // todavía no respondió: lo maneja el bloque determinístico dedicado que
          // está más abajo en esta misma función, que arma la respuesta con los
          // datos reales del turno ("¡Tu turno está confirmado con X para el Y!").
          //
          // Antes esto caía en la rama de abajo (hasClinicaContext) y se lo comía el
          // router de intercalada, que devolvía true y cortaba la ejecución — el
          // handler determinístico nunca llegaba a correr. Caso real: paciente que
          // recibe "confirmar_turno_solicitado" y responde "Hola buenos días muchas
          // gracias" → el bot le contestaba "Perdón, no entendí tu mensaje.".
          //
          // Ojo con la diferencia entre los dos estados de este flujo:
          //   - hasClinicaTemplate  → template recién enviado, SIN responder aún  → handler determinístico
          //   - clinicaFollowup     → ya se le respondió; lo que sigue (preguntas,
          //                            "sí quiero otro turno") sí va por el router.
          createConversationLogger(userPhoneNumber, config.id, "router-primary").info(
            '[Router primario] Template informativo de la clínica sin responder — cede al handler determinístico',
            { tipoClinica },
          )
        } else if (!hasInterjectionFlow && hasClinicaContext && !hasRealFlow && !isObviousStepInput(userMessage)) {
          // Paso 5c (18/8/2026): cierra parcialmente el hueco de la rama de abajo.
          // Caso "solo contexto de clínica" (sin ningún flujo real activo) — acá SÍ es
          // seguro consultar al AI Dispatcher, no hay una selección numérica de paso con
          // la que pueda chocar. El reagendamiento en solitario sigue excluido a
          // propósito (ver comentario de la rama siguiente).
          dispatcherAlreadyAttempted = true
          const handled = await runInterjectionInActiveFlow(userPhoneNumber, userMessage, config, value, detActive)
          if (handled) return
        } else {
          // Hueco remanente (18/8/2026, caso tel. 1164160904): a esta rama solo puede
          // llegar el reagendamiento activo en solitario (hasRealFlow vía reschedule,
          // sin ningún otro sub-flujo). Se excluye a propósito: el asistente de
          // reagendamiento tiene su PROPIA selección de turno por texto libre, y el
          // router de intercalada podría chocar con ella. Se sigue logueando para
          // confirmar con evidencia real si conviene ampliar la cobertura acá también.
          createConversationLogger(userPhoneNumber, config.id, "router-primary-gap").warn(
            "[Router primario] Ninguna rama ejecutada — mensaje cae a la cascada vieja sin pasar por el AI Dispatcher",
            { hasActiveFlow, hasInterjectionFlow, hasClinicaContext, isObvio: isObviousStepInput(userMessage) }
          )
        }
      }
    }

    // ============================================================================
    // SPRINT 14b-1: RESPUESTA DEL PACIENTE A OFERTA DE REAGENDAMIENTO POST-CANCELACIÓN
    // Cuando la clínica canceló un turno y ofrecimos reagendar, el paciente responde "1" o "2".
    // "1" → quiere nuevo turno: limpiamos el estado y dejamos caer a Sprint 9 (booking flow)
    // "2" → no quiere: limpiamos el estado y enviamos despedida
    // Otro → re-preguntamos
    // (Se salta si el router de intención está manejando este estado.)
    // ============================================================================
    if (!clinicaRouterOn && (message.type === "text" || message.type === "button" || message.type === "interactive") && config.cliente_id) {
      const clinicaFollowup = await getClinicaFollowupData(userPhoneNumber, config.id)
      if (clinicaFollowup) {
        const clinicaOfferCtx: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }
        const trimmed = userMessage.trim()
        // Normalizamos (minúsculas y sin tildes) para que los patrones no dependan de acentos.
        const trimmedNorm = trimmed.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
        const isCancelled = clinicaFollowup.kind !== 'confirmed'
        // Teléfono para derivar: el Número de Derivación de la config; el del template es fallback.
        const clinicaPhone = telefonoParaMensajes(config) || clinicaFollowup.telefonoContacto || ''

        // ── Sólo la pregunta por el MOTIVO (28/10/2026) ─────────────────────
        //
        // Acá decía: la palabra "saber", "entender", "explic"… o cualquier
        // mensaje terminado en "?". Con eso, "¿sabés cuánto vale la consulta?"
        // recibía "No tengo el detalle del motivo por parte de la clínica" —
        // la respuesta a una pregunta que el paciente no hizo. Reportado con
        // dos conversaciones reales el 28/10/2026.
        //
        // Ahora la regla es angosta y vive en un módulo aparte, con los casos
        // reales como prueba. Lo que no es el motivo no es asunto de este
        // bloque: se limpia el seguimiento y el mensaje sigue por el pipeline
        // normal, que consulta la información de la clínica, deriva por LO QUE
        // se preguntó y encima recuerda el turno.
        const looksLikeQuestion = preguntaPorElMotivo(trimmed)

        // Mensaje de derivación: reconoce que no tenemos el motivo y deriva a la clínica.
        // Reusa el mismo estilo que ya usamos en otros flujos ("comunicate ... al *telefono*").
        const buildUnknownReasonMessage = (withOffer: boolean): string => {
          let m = "No tengo el detalle del motivo por parte de la clínica."
          m += clinicaPhone
            ? ` Para más información podés comunicarte directamente con la clínica al *${clinicaPhone}*.`
            : " Para más información podés comunicarte directamente con la clínica."
          if (withOffer) {
            m += "\n\nMientras tanto, ¿querés que busquemos un nuevo turno disponible?\n\n1. Sí, quiero un nuevo turno\n2. No, gracias"
          }
          return m
        }

        // Envía un mensaje directo con (o sin) botones 1/2, con fallback a texto.
        const sendClinicaMessage = async (msg: string, withButtons: boolean, tag: string) => {
          if (withButtons) {
            try {
              await sendWhatsAppInteractive(clinicaOfferCtx.phoneNumberId, clinicaOfferCtx.accessToken, clinicaOfferCtx.userPhoneNumber, msg, [
                { id: "1", title: "Sí, quiero turno" },
                { id: "2", title: "No, gracias" },
              ])
              await saveConversationMessage({ id: nanoid(), role: "assistant", content: msg, timestamp: new Date().toISOString(), phoneNumber: userPhoneNumber, configId: config.id })
              appendToHistory(userPhoneNumber, { role: 'bot', text: msg, timestamp: Date.now() }).catch(() => {})
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            } catch {
              // fallthrough a texto plano
            }
          }
          await sendDirectResponse(clinicaOfferCtx, msg, tag)
        }

        if (isCancelled) {
          // Flujo turno_cancelado_clinica: hay oferta 1/2 de nuevo turno.
          const wantsNew = trimmedNorm === '1' || /^(si|sip|dale|de una|obvio|claro)\b/.test(trimmedNorm) || /\bquiero\b/.test(trimmedNorm) || /\b(nuevo|otro)\s+turno\b/.test(trimmedNorm)
          const doesntWant = trimmedNorm === '2' || /^no\b/.test(trimmedNorm)

          // PRIORIDAD: una pregunta ("¿por qué?", "quiero saber por qué...") se responde
          // con desconocimiento + derivación, y se vuelve a ofrecer 1/2 sin perder el estado.
          if (looksLikeQuestion) {
            await sendClinicaMessage(buildUnknownReasonMessage(true), true, "clinica_cancellation_unknown_reason")
            return
          }

          if (wantsNew) {
            await clearClinicaCancellationOffer(userPhoneNumber, config.id)
            // Caer al flujo normal de solicitud de turno (Sprint 9 maneja "1" como Solicitar turno)
            // No hacemos return — el mensaje será procesado por Sprint 9
          } else if (doesntWant) {
            await clearClinicaCancellationOffer(userPhoneNumber, config.id)
            await sendDirectResponse(clinicaOfferCtx, "Entendido. Si en algún momento querés gestionar un turno, escribime. ¡Hasta pronto!", "clinica_cancellation_declined")
            return
          } else if (traeOtraConsulta(trimmed)) {
            // Una consulta de otro tema con la oferta 1/2 pendiente (28/10/2026).
            // Antes caía en el "re-ofertar" de abajo y recibía el texto del
            // motivo. Se deja pasar: el pipeline la responde, y el paciente
            // puede volver a pedir turno cuando quiera.
            await clearClinicaCancellationOffer(userPhoneNumber, config.id)
            // Sin return: sigue la cascada.
          } else {
            // No es 1/2, ni el motivo, ni una consulta: re-ofertamos sin
            // afirmar nada.
            await sendClinicaMessage(buildUnknownReasonMessage(true), true, "clinica_cancellation_reask")
            return
          }
        } else {
          // Flujo turno_confirmado_clinica: no hay oferta 1/2, solo seguimiento.
          if (looksLikeQuestion) {
            // No tenemos más detalles del turno/estado que los ya enviados → derivar a la clínica.
            await sendClinicaMessage(buildUnknownReasonMessage(false), false, "clinica_confirmation_unknown_reason")
            return
          }
          // Cualquier otro mensaje (gracias, etc.): limpiamos el seguimiento y dejamos que
          // el pipeline normal lo maneje (despedida, nueva consulta, etc.).
          await clearClinicaCancellationOffer(userPhoneNumber, config.id)
        }
      }
    }

    // ============================================================================
    // SPRINT 14b-2: PRIMER MENSAJE DEL PACIENTE TRAS TEMPLATE INFORMACIONAL DE CLÍNICA
    // turno_cancelado_clinica → informar cancelación + ofrecer reagendamiento si aplica
    // turno_confirmado_clinica → confirmar que el turno está confirmado
    // En ambos casos respondemos de forma determinista (sin OpenAI) y limpiamos el contexto.
    // ============================================================================
    if ((message.type === "text" || message.type === "button" || message.type === "interactive") && config.cliente_id) {
      const clinicaContext = await getAppointmentContext(userPhoneNumber, config.id)
      const clinicaTipoMensaje = (clinicaContext as any)?.tipo_mensaje as string | undefined

      if (clinicaTipoMensaje === 'turno_cancelado_clinica' || clinicaTipoMensaje === 'turno_confirmado_clinica') {
        const clinicaInfoCtx: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }

        // Extraer datos del contexto plano (viene del proxylistener, no tiene estructura ChatbotData estándar)
        const rawCtx = clinicaContext as any
        const fechaCruda: string = rawCtx.fecha_formateada || rawCtx.fecha
          || rawCtx.turnos?.[0]?.fecha_formateada || rawCtx.turnos?.[0]?.fecha || ''
        // 31/8/2026: el sistema de la clínica manda fecha_formateada en ISO
        // ("2026-08-31") para este template, así que el mensaje quedaba
        // "para el 2026-08-31". Se formatea a algo legible ("lunes, 31 de agosto
        // de 2026"); si no es una fecha reconocible, se deja tal cual.
        const fecha: string = /^\d{4}-\d{2}-\d{2}$/.test(fechaCruda.trim())
          ? formatDateWithDayOfWeek(fechaCruda.trim())
          : fechaCruda
        const hora: string = rawCtx.hora_formateada || rawCtx.hora
          || rawCtx.turnos?.[0]?.hora_formateada || rawCtx.turnos?.[0]?.hora || ''
        const profesionalRaw: string = rawCtx.profesional || rawCtx.turnos?.[0]?.profesional || ''
        // Formatear nombre del profesional: "CARO, YURANI" → "Caro, Yurani"
        const profesional = profesionalRaw
          ? profesionalRaw.split(' ').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ')
          : ''
        const admiteReagendamiento: boolean = (rawCtx.admite_reagendamiento === true
          || rawCtx.turnos?.[0]?.admite_reagendamiento === true)
          && config.permitirReagendamiento !== false
        const telefonoContacto: string = rawCtx.telefono_contacto || ''

        // Siempre limpiar el contexto — próximos mensajes van al flujo normal
        await clearAppointmentContext(userPhoneNumber, config.id)

        if (clinicaTipoMensaje === 'turno_cancelado_clinica') {
          void recordDiag(config.id, DIAG.CLINICA_TURNO_CANCELADO)
          let responseMsg = 'Lamentamos que tu turno'
          if (profesional) responseMsg += ` con *${profesional}*`
          if (fecha) responseMsg += ` del *${fecha}*`
          if (hora) responseMsg += ` a las *${hora}*`
          responseMsg += ' haya sido cancelado por la clínica.'

          if (admiteReagendamiento) {
            responseMsg += '\n\nSi querés, podemos ayudarte a buscar un nuevo turno disponible.'
            // Guardar estado de oferta con el Número de Derivación de la config
            // (config.escalationPhoneNumber, filtrado por `telefonoParaMensajes`).
            // El teléfono del template es solo fallback.
            await saveClinicaCancellationOffer(userPhoneNumber, config.id, {
              kind: 'cancelled',
              telefonoContacto: telefonoParaMensajes(config) || telefonoContacto || '',
            })
            let interactiveSent = false
            try {
              await sendWhatsAppInteractive(clinicaInfoCtx.phoneNumberId, clinicaInfoCtx.accessToken, clinicaInfoCtx.userPhoneNumber, responseMsg, [
                { id: "1", title: "Sí, quiero turno" },
                { id: "2", title: "No, gracias" },
              ])
              await saveConversationMessage({ id: nanoid(), role: "assistant", content: responseMsg, timestamp: new Date().toISOString(), phoneNumber: userPhoneNumber, configId: config.id })
              appendToHistory(userPhoneNumber, { role: 'bot', text: responseMsg, timestamp: Date.now() }).catch(() => {})
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              interactiveSent = true
            } catch {
              // sendDirectResponse handles saveConversationMessage, appendToHistory, updateWhatsAppStats internally
              await sendDirectResponse(clinicaInfoCtx, responseMsg + '\n\n1. Sí, quiero un nuevo turno\n2. No, gracias', "clinica_cancellation_info")
            }
            if (!interactiveSent) { /* stats handled by sendDirectResponse fallback */ }
          } else {
            // Derivación con el Número de Derivación de la config; el del template es fallback.
            const derivPhone = telefonoParaMensajes(config) || telefonoContacto
            if (derivPhone) responseMsg += `\n\nPara consultas, podés comunicarte con la clínica al ${derivPhone}.`
            // sendDirectResponse handles saveConversationMessage, appendToHistory, updateWhatsAppStats internally
            await sendDirectResponse(clinicaInfoCtx, responseMsg, "clinica_cancellation_info")
          }

          return
        }

        if (clinicaTipoMensaje === 'turno_confirmado_clinica') {
          let responseMsg = '¡Tu turno está confirmado'
          if (profesional) responseMsg += ` con *${profesional}*`
          if (fecha) responseMsg += ` para el *${fecha}*`
          if (hora) responseMsg += ` a las *${hora}*`
          responseMsg += '! ✅\n\nSi necesitás algo más, no dudes en escribirme.'
          void recordDiag(config.id, DIAG.CLINICA_TURNO_CONFIRMADO)
          await sendDirectResponse(clinicaInfoCtx, responseMsg, "clinica_confirmation_info")

          // ── Si además preguntó algo, se le responde (28/10/2026) ──────────
          //
          // Este bloque respondía la confirmación y cortaba, sin mirar qué
          // había escrito el paciente. El caso real: "Gracias, sabés cuánto
          // vale la consulta?" recibía sólo "¡Tu turno está confirmado!", y la
          // pregunta quedaba sin contestar hasta que la repetía.
          //
          // Ahora la confirmación sale igual —es lo primero que el paciente
          // necesita leer— y la consulta sigue por la cascada, que la
          // responde. Son dos mensajes, como hubiera hecho una persona.
          //
          // El seguimiento se guarda SÓLO si no hay nada más que responder:
          // si lo guardáramos igual, el pipeline de abajo volvería a entrar en
          // el bloque de clínica en el próximo mensaje.
          if (traeOtraConsulta(userMessage)) {
            createConversationLogger(userPhoneNumber, config.id, "clinica-confirmacion").info(
              "El paciente confirmó y además preguntó otra cosa: la consulta sigue al pipeline",
            )
            // El contexto deja de ser "template de clínica recién llegado".
            //
            // Sin esto, el `tipo_mensaje` quedaría en `turno_confirmado_clinica`
            // y el próximo mensaje del paciente volvería a entrar en este mismo
            // bloque: recibiría la confirmación por segunda vez en vez de una
            // respuesta. Los datos del turno se conservan —el pipeline los usa
            // para recordarle cuándo es— y sólo cambia la marca de origen, que
            // es lo que ya hace el reconstructor de contexto cuando el mensaje
            // no vino de un template.
            await saveAppointmentContext(userPhoneNumber, config.id, {
              ...(clinicaContext as any),
              tipo_mensaje: 'user_initiated',
            }).catch(() => {})
            // Sin return: sigue la cascada con el mismo mensaje.
          } else {
            // Guardar seguimiento para manejar preguntas posteriores (ej: "¿por
            // qué?") derivándolas a la clínica en vez de caer al pipeline
            // genérico. Usamos el Número de Derivación de la config; el del
            // template es solo fallback.
            await saveClinicaCancellationOffer(userPhoneNumber, config.id, {
              kind: 'confirmed',
              telefonoContacto: telefonoParaMensajes(config) || telefonoContacto || '',
            })
            return
          }
        }
      }
    }

    // ============================================================================
    // GUARDA GLOBAL DE PRE-FLOWS (incidente 2026-07-06): si hay un flujo POR PASOS
    // activo (reagendamiento, reserva de paciente existente/nuevo, booking), los
    // interceptores Sprint 14/16/17 NO deben correr: los inputs del paso ("15", "1",
    // "ver_mas") no son confirmaciones ni consultas — son datos del flujo. Sin esta
    // guarda, "15" (selección de turno) fue clasificado por el NLU como aclaración
    // de horario y desvió el flujo; además cada mensaje pagaba 1-2 llamadas a GPT.
    // ============================================================================
    // Refactor Paso 2: mismo cálculo que la guarda de arriba, centralizado
    // (ver lib/conversation-state/active-flow.ts → hasStepFlow).
    const stepFlowActiveForPreflows =
      (message.type === "text" || message.type === "button" || message.type === "interactive")
        ? (await resolveActiveFlow(userPhoneNumber, config.id)).hasStepFlow
        : false
    if (stepFlowActiveForPreflows) {
      console.info("[PREFLOW-GUARD] Flujo por pasos activo — interceptores Sprint 14/16/17 omitidos")
    }

    // ============================================================================
    // SPRINT 14: INTERCEPTAR CONFIRMACION/CANCELACION DIRECTA (PRIORIDAD ALTA)
    // Detecta "Confirmo", "Cancelo", "Voy", "No puedo", etc. por texto libre
    // cuando hay un template reciente (ventana 24h) pero sin flowState pendiente
    // IMPORTANTE: Ejecutar ANTES de despedida porque "La confirmo. Gracias" contiene "Gracias"
    // ============================================================================
    if (message.type === "text" || message.type === "button" || message.type === "interactive") {
      const directConfirmFlags = await getEffectiveFeatureFlags(config.id)

      if (directConfirmFlags.directConfirmCancelDetection && config.cliente_id && !stepFlowActiveForPreflows) {
  
        
        const directActionResult = await detectDirectConfirmationPreFlow(
          userPhoneNumber,
          config.id,
          config.cliente_id,
          userMessage,
          true // useNLU habilitado
        )
        
        if (directActionResult.detected && directActionResult.appointmentContext) {
          const appointmentCtx = directActionResult.appointmentContext as ChatbotData
          const patientName = appointmentCtx.paciente?.nombres || "Estimado/a"
          
          if (directActionResult.action === "confirm") {
            
            const confirmCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }

            // appointment_id se conserva para trackeo de eventos
            const appointmentId = appointmentCtx.appointment_id
              || (Array.isArray(appointmentCtx.turnos) && appointmentCtx.turnos[0]?.agenda_id)
              || null
            const tieneProxy = !!config.proxy
            const tieneFecha = !!(Array.isArray(appointmentCtx.turnos) && appointmentCtx.turnos[0]?.fecha)
            const tieneDni = !!appointmentCtx.paciente?.dni

            if (!tieneProxy || !tieneFecha || !tieneDni) {
              console.warn("[PROXY] Confirmacion de turno omitida — datos insuficientes", {
                tieneProxy,
                tieneFecha,
                tieneDni,
              })
              // Este era el mensaje del caso Omar Chocobar: invitaba a
              // reintentar algo que sin documento no puede funcionar nunca, y
              // el paciente lo tocó tres veces. Ahora se deriva a la clínica.
              // Ver `mensajeFalloConfirmacion`.
              const motivoDelFallo: MotivoFalloConfirmacion =
                !tieneDni && tieneProxy && tieneFecha ? "sin_documento" : "falla_tecnica"
              await sendDirectResponse(
                confirmCtx,
                mensajeFalloConfirmacion(motivoDelFallo, telefonoParaMensajes(config)),
                motivoDelFallo === "sin_documento" ? "direct_confirm_sin_documento" : "direct_confirm_error",
              )
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            // Llamar al proxy PRIMERO — el mensaje al usuario depende de la respuesta
            try {
              const turnoAConfirmar = Array.isArray(appointmentCtx.turnos) && appointmentCtx.turnos[0]
              const confirmPayload = {
                Cliente_Id: config.cliente_id,
                Action: "confirmar_turno",
                fecha: turnoAConfirmar?.fecha,
                paciente_datos: {
                  // Con trim, por lo mismo que en confirmarTurnoEnProxy.
                  dni: String(appointmentCtx.paciente?.dni || "").trim(),
                },
              }
              console.info("[PROXY] Enviando confirmacion de turno", {
                url: config.proxy,
                payload: confirmPayload,
              })
              const confirmProxyResponse = await fetchWithRetry(
                config.proxy,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(confirmPayload),
                },
                TIMEOUTS.PROXY_TIMEOUT,
                // retryOn5xx (31/8/2026): ver comentario en confirmarTurnoEnProxy —
                // reconfirmar es idempotente del lado del proxy, así que reintentar
                // ante un 500 es seguro.
                { maxRetries: 2, initialDelayMs: 2000, maxDelayMs: 10000, backoffMultiplier: 2, retryOn5xx: true }
              )
              let confirmProxyBody: ProxyConfirmBody | null = null
              let confirmProxyBodyText = ""
              try {
                confirmProxyBodyText = await confirmProxyResponse.text()
                confirmProxyBody = confirmProxyBodyText ? JSON.parse(confirmProxyBodyText) : null
              } catch {
                confirmProxyBody = null
              }
              console.info("[PROXY] Respuesta confirmacion de turno", {
                httpStatus: confirmProxyResponse.status,
                ok: confirmProxyResponse.ok,
                body: confirmProxyBody,
              })

              const proxySuccess = confirmProxyResponse.ok && confirmacionImpacto(confirmProxyBody)

              if (!proxySuccess) {
                const motivoFalloTexto: MotivoFalloConfirmacion = esTurnoNoEncontrado(confirmProxyBody)
                  ? "turno_no_encontrado"
                  : "falla_tecnica"
                console.error("[PROXY] El proxy no confirmó el turno", {
                  httpStatus: confirmProxyResponse.status,
                  motivo: motivoFalloTexto,
                  body: confirmProxyBody,
                })
                await sendDirectResponse(
                  confirmCtx,
                  mensajeFalloConfirmacion(motivoFalloTexto, telefonoParaMensajes(config)),
                  motivoFalloTexto === "turno_no_encontrado"
                    ? "direct_confirm_turno_no_encontrado"
                    : "direct_confirm_proxy_error"
                )
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }

              // Proxy confirmó con éxito — recién ahora enviamos el mensaje al usuario
              const confirmResponse = buildConfirmationMessage(appointmentCtx, 0)
              await sendDirectResponse(confirmCtx, confirmResponse, "direct_confirm")

              // Marcar el turno como confirmado para no volver a ofrecer "Confirmar asistencia"
              await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(appointmentCtx))

              // Trackear evento
              await trackAppointmentEvent({
                clienteId: config.cliente_id,
                phoneNumber: userPhoneNumber,
                eventType: "template_confirmed",
                timestamp: new Date().toISOString(),
                appointmentId: String(appointmentId),
                metadata: { method: "direct_text" },
              })
            } catch (proxyError) {
              console.error("[PROXY] Error enviando confirmacion al proxy:", proxyError)
              await sendDirectResponse(confirmCtx, "Hubo un problema al confirmar tu turno. Por favor intentá de nuevo en unos momentos.", "direct_confirm_exception")
            }
            
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
          
          if (directActionResult.action === "cancel") {

            // Construir detalles del turno para el mensaje. ChatbotData no tiene un
            // campo singular "turno" (tiene "turnos[]"), por eso `appointmentCtx.turno`
            // era siempre undefined y este mensaje mostraba el placeholder genérico
            // "Tu turno programado" en vez de la fecha/hora/profesional/sede reales
            // (mismo bug que en "ask_explicit" — caso Ricardo, tel. 1157346398,
            // 9/7/2026: ver PLAN-DE-TRABAJO.md).
            const turnoParaCancel: any = appointmentCtx.turno
              || (Array.isArray(appointmentCtx.turnos) && appointmentCtx.turnos[0])
              || null
            const turnoDetails = turnoParaCancel && (turnoParaCancel.fecha || turnoParaCancel.fecha_formateada)
              ? `📅 ${turnoParaCancel.fecha_formateada || turnoParaCancel.fecha} a las ${turnoParaCancel.hora_formateada || turnoParaCancel.hora}\n👨‍⚕️ ${turnoParaCancel.profesional || ""}\n📍 ${turnoParaCancel.sede || ""}`
              : "Tu turno programado"
            
            const cancelPrompt = buildCancelConfirmationPrompt(patientName, turnoDetails)
            
            const cancelCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }
            
            // Establecer flowState para esperar la doble confirmación
            await setFlowState(userPhoneNumber, config.id, {
              state: "awaiting_cancel_confirmation",
              appointmentId: String(appointmentCtx.appointment_id),
              patientName,
              timestamp: Date.now(),
            })
            
            await sendDirectResponse(cancelCtx, cancelPrompt, "direct_cancel_prompt")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          if (directActionResult.action === "clarify_time") {

            // El paciente tenía otro horario en mente (ej: "me habían dicho que era 15:30").
            // NO es cancelación: se informa el horario correcto — el sistema es la fuente de verdad.
            // Soporta ambos formatos de contexto: turno único o turnos[].
            const turnoClarify: any = appointmentCtx.turno
              || (Array.isArray(appointmentCtx.turnos) && appointmentCtx.turnos[0])
              || null

            // Solo interceptar si tenemos los datos REALES del turno. Sin fecha/hora,
            // el mensaje genérico ("el horario válido es el que te enviamos") confunde
            // más de lo que aclara — mejor dejar que el pipeline normal procese el mensaje.
            if (turnoClarify && (turnoClarify.fecha || turnoClarify.fecha_formateada) && (turnoClarify.hora || turnoClarify.hora_formateada)) {
              const turnoDetailsClarify = `📅 ${turnoClarify.fecha_formateada || turnoClarify.fecha} a las ${turnoClarify.hora_formateada || turnoClarify.hora}\n👨‍⚕️ ${turnoClarify.profesional || ""}\n📍 ${turnoClarify.sede || ""}`

              const clarifyMessage = buildTimeClarificationResponse(patientName, turnoDetailsClarify)

              const clarifyCtx: DirectResponseContext = {
                phoneNumberId: value.metadata.phone_number_id,
                accessToken: config.accessToken,
                userPhoneNumber,
                configId: config.id,
                clienteId: config.cliente_id,
              }

              await sendDirectResponse(clarifyCtx, clarifyMessage, "time_clarification")
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
            console.info("[CLARIFY-TIME] Sin datos de turno en contexto — no se intercepta, sigue pipeline normal")
          }

          if (directActionResult.action === "ask_explicit") {

            // Igual que en "clarify_time": ChatbotData no tiene un campo singular
            // "turno", tiene "turnos[]" — `appointmentCtx.turno` es siempre undefined,
            // por eso este mensaje mostraba el placeholder genérico "Tu turno programado"
            // en vez de la fecha/hora/profesional/sede reales. Caso Ricardo, tel.
            // 1157346398, 9/7/2026: ver PLAN-DE-TRABAJO.md.
            const turnoExplicit: any = appointmentCtx.turno
              || (Array.isArray(appointmentCtx.turnos) && appointmentCtx.turnos[0])
              || null

            const turnoDetailsExplicit = turnoExplicit && (turnoExplicit.fecha || turnoExplicit.fecha_formateada)
              ? `📅 ${turnoExplicit.fecha_formateada || turnoExplicit.fecha} a las ${turnoExplicit.hora_formateada || turnoExplicit.hora}\n👨‍⚕️ ${turnoExplicit.profesional || ""}\n📍 ${turnoExplicit.sede || ""}`
              : "Tu turno programado"

            const askExplicitMessage = buildAskExplicitConfirmationMessage(turnoDetailsExplicit)

            const askExplicitCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }

            // 8/9/2026 (caso Roberto Brullo, tel. 1151144710): esta rama hacía la
            // pregunta y NO guardaba ningún estado. Cuando el paciente contestaba
            // "1", nadie sabía a qué pregunta estaba respondiendo: el NLU lo
            // clasificaba (correctamente) como "otro" — un número suelto sin
            // contexto no es una intención — y el mensaje terminaba en el
            // dispatcher, que mostraba el menú de bienvenida. El paciente había
            // confirmado su asistencia y el turno quedaba sin confirmar.
            //
            // Se reusa 'awaiting_cancel_and_reschedule_confirm' porque su handler
            // ya tiene exactamente el mapeo de este menú para el "1" (confirmar
            // asistencia contra el proxy). La variante distingue el "2", que acá
            // es cancelar a secas.
            await setFlowState(userPhoneNumber, config.id, {
              type: 'awaiting_cancel_and_reschedule_confirm',
              createdAt: new Date().toISOString(),
              turnoIndex: 0,
              menuVariant: 'confirmar_o_cancelar',
            })

            await sendDirectResponse(askExplicitCtx, askExplicitMessage, "ask_explicit_confirmation")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
        }
      }
    }

    // ============================================================================
    // SPRINT 16: INTERCEPTAR CONSULTAS INFORMATIVAS (DIRECCION, HORARIO, ETC.)
    // Detecta "¿Cuál es la dirección?", "¿A qué hora es?", "¿Con quién es?", etc.
    // cuando hay un turno en contexto (appointmentData)
    // Responde directamente con la información solicitada sin reiniciar el flujo
    // IMPORTANTE: Ejecutar DESPUES de confirmación/cancelación pero ANTES de despedidas
    // ============================================================================
    if (message.type === "text") {
      const infoQueryFlags = await getEffectiveFeatureFlags(config.id)

      if (infoQueryFlags.directInformationalQuery && !stepFlowActiveForPreflows) {
        
        // Obtener el appointmentContext si existe
        const appointmentData = await getAppointmentContext(userPhoneNumber, config.id)
        
        const infoQueryResult = await detectInformationalQueryPreFlow(
          userMessage,
          userPhoneNumber,
          config.id,
          appointmentData,
          true // useNLU para casos ambiguos
        )
        
        if (infoQueryResult.detected && infoQueryResult.response) {
          
          const infoCtx: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }
          
          await sendDirectResponse(infoCtx, infoQueryResult.response, "informational_query")
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }
      }
    }

    // ============================================================================
    // SPRINT 17: INTERCEPTAR MENSAJES CONTEXTUALES POST-ACCIÓN
    // Detecta mensajes como "Está con neumonía" después de una cancelación
    // y responde empáticamente sin reiniciar el flujo de bienvenida
    // ============================================================================
    if (message.type === "text") {
      const postActionFlags = await getEffectiveFeatureFlags(config.id)

      if (postActionFlags.postActionContextHandler && !stepFlowActiveForPreflows) {
        
        const postActionResult = await detectPostActionContextPreFlow(
          userMessage,
          userPhoneNumber,
          config.id,
          true // useNLU para casos ambiguos
        )
        
        if (postActionResult.detected) {
          
          // Si hay respuesta directa, enviarla
          if (postActionResult.response) {
            const postActionCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }
            
            await sendDirectResponse(postActionCtx, postActionResult.response, "post_action_response")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
          
          // Si debe pasar a OpenAI con contexto, continuar pero con contexto inyectado
          // TODO: Implementar paso a OpenAI con contexto post-acción
          // Por ahora, si no hay respuesta directa, continuar con flujo normal
        }
      }
    }
    
    // ============================================================================
    // SPRINT 12: INTERCEPTAR DESPEDIDAS PRE-FLUJO
    // Detecta "gracias", "chau", etc. ANTES de iniciar detección de paciente
    // NOTA: Se ejecuta DESPUES de confirmación/cancelación para evitar falsos positivos
    // ============================================================================
    if (message.type === "text") {
      const farewellFlags = await getEffectiveFeatureFlags(config.id)

      // No interceptar despedidas si el paciente está en medio de un flujo activo:
      // evita falsos positivos que secuestran respuestas del flujo (ej: un DNI leído como "chau").
      // (Refactor Paso 2: cálculo centralizado — ver lib/conversation-state/active-flow.ts.)
      const farewellFlow = await resolveActiveFlow(userPhoneNumber, config.id)
      const farewellActiveFlow =
        farewellFlow.detection || farewellFlow.existing || farewellFlow.newPatient ||
        farewellFlow.reschedule || farewellFlow.booking

      if (farewellFlags.directFarewellDetection && !farewellActiveFlow) {

        const farewellResult = await detectFarewellPreFlow(
          userMessage,
          userPhoneNumber,
          config.id,
          true // useNLU para casos ambiguos
        )
        
        if (farewellResult.isFarewell && farewellResult.response) {
          
          const farewellCtx: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }
          
          await sendDirectResponse(farewellCtx, farewellResult.response, "farewell_sent")
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }
      }
    }

    // ============================================================================
    // SPRINT 13: INTERCEPTAR NUMERO EQUIVOCADO PRE-FLUJO
    // Detecta "se equivocaron de numero", "no soy esa persona", etc.
    // ANTES de iniciar deteccion de paciente
    // ============================================================================
    if (message.type === "text") {
      const wrongNumberFlags = await getEffectiveFeatureFlags(config.id)

      // No interceptar "número equivocado" si el paciente está en medio de un flujo
      // activo: evita que respuestas como "no tengo turno" cierren la conversación.
      // (Refactor Paso 2: cálculo centralizado — ver lib/conversation-state/active-flow.ts.)
      const wrongNumberFlow = await resolveActiveFlow(userPhoneNumber, config.id)
      const wrongNumberActiveFlow =
        wrongNumberFlow.detection || wrongNumberFlow.existing || wrongNumberFlow.newPatient ||
        wrongNumberFlow.reschedule || wrongNumberFlow.booking

      if (wrongNumberFlags.directWrongNumberDetection && !wrongNumberActiveFlow) {

        // Verificar si hubo recordatorio reciente (ventana de 24h)
        let hasRecentReminder = false
        if (config.cliente_id) {
          const templateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)
          hasRecentReminder = templateSentAt !== null
        }
        
        // Datos para distinguir "número equivocado" de "confundió al profesional
        // con el destinatario" (8/9/2026, caso "Este celular no es de Orozco Marta").
        const ctxParaWrongNumber = await getAppointmentContext(userPhoneNumber, config.id).catch(() => null)
        const turnoWN: any = ctxParaWrongNumber?.turnos?.[0]
        const datosTurnoWN = {
          profesional: turnoWN?.profesional || undefined,
          titular: [ctxParaWrongNumber?.paciente?.nombres, ctxParaWrongNumber?.paciente?.apellido]
            .filter(Boolean)
            .join(' ')
            .trim() || undefined,
        }

        const wrongNumberResult = await detectWrongNumberPreFlow(
          userMessage,
          userPhoneNumber,
          config.id,
          hasRecentReminder,
          datosTurnoWN
        )

        const wrongNumberCtx: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }

        // Confundió al profesional con el destinatario: NO se marca el teléfono,
        // se aclara quién es quién y el turno sigue vigente.
        if (!wrongNumberResult.isWrongNumber && wrongNumberResult.response) {
          await sendDirectResponse(wrongNumberCtx, wrongNumberResult.response, "wrong_number_confusion_profesional")
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        if (wrongNumberResult.isWrongNumber && wrongNumberResult.response) {
  await sendDirectResponse(wrongNumberCtx, wrongNumberResult.response, "wrong_person_confirmed")
  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
  return
  }
  }
  }
  
  // ============================================================================
  // SPRINT 18: NLU FALLBACK ROUTER
  // Cuando ningún handler específico detecta intención con alta confianza,
  // este handler NLU actúa como "fallback inteligente" para clasificar la intención real
  // Resuelve false positives y redirige al flujo correcto
  // ============================================================================
  if (message.type === "text") {
    const nluFallbackFlags = await getEffectiveFeatureFlags(config.id)
    
    if (nluFallbackFlags.nluFallbackRouter) {

      /**
       * ── Acá se salteaba el NLU fallback, y nunca se salteó (18/11/2026) ─
       *
       * La guarda leía `specialized_assistant_active:*` en Redis para no
       * interceptar las respuestas del paciente a un asistente especializado
       * de OpenAI. Esa clave NO LA ESCRIBE NADIE: era del camino de la
       * Assistants API, dada de baja el 26/8/2026, y quedaron sólo dos
       * lectores y ningún escritor.
       *
       * O sea que la condición era siempre falsa. Menos mal: adentro llamaba
       * a `logger`, que en esta función no existe —el archivo arma uno por
       * conversación con `createConversationLogger`—, así que el día que esa
       * clave hubiera aparecido, el bot habría cortado con "logger is not
       * defined" en vez de saltear nada.
       */

      // Obtener el appointmentContext si existe
      const appointmentData = await getAppointmentContext(userPhoneNumber, config.id)

      // ¿El turno activo ya fue confirmado? Si es así, no debemos volver a ofrecer
      // "Confirmar asistencia" cuando el paciente escribe texto libre (ej: "¿puedo obtener otro turno?")
      const appointmentAlreadyConfirmed = await isAppointmentConfirmed(
        userPhoneNumber,
        config.id,
        getAppointmentRef(appointmentData)
      )

      // 7/9/2026: hay un recordatorio abierto esperando respuesta. Con esta señal
      // las reglas se abstienen sobre mensajes cortos ("si mucha gracias") en vez
      // de resolverlos como despedida, y decide la IA, que ve la pregunta.
      const hayConfirmacionPendiente = config.cliente_id
        ? await isWithinTemplateWindow(config.cliente_id, userPhoneNumber).catch(() => false)
        : false

      const nluFallbackResult = await detectNLUFallbackPreFlow(
        userPhoneNumber,
        userMessage,
        config.id,
        appointmentData,
        undefined, // conversationHistory - puede agregarse después si es necesario
        telefonoParaMensajes(config), // Número de derivación para consultas que no podemos responder
        appointmentAlreadyConfirmed,
        hayConfirmacionPendiente
      )
      
      if (nluFallbackResult.shouldHandle && nluFallbackResult.response) {
        
        const nluCtx: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }
        
        await sendDirectResponse(nluCtx, nluFallbackResult.response, "nlu_fallback_response")
        
        // Si fue confirmación, actualizar stats y marcar el turno como confirmado
        if (nluFallbackResult.result?.intent === "confirmar_asistencia" && appointmentData) {
          await trackAppointmentEvent(config.cliente_id, userPhoneNumber, "direct_confirm", appointmentData.appointment_id)
          await markAppointmentConfirmed(userPhoneNumber, config.id, getAppointmentRef(appointmentData))
        }
        
        // Si fue cancelación, establecer flowState para doble confirmación
        if (nluFallbackResult.result?.intent === "cancelar_turno") {
          if (appointmentData) {
            // Buscar el turnoIndex (0 por defecto si hay turnos)
            const turnoIdx = (appointmentData.turnos && appointmentData.turnos.length > 0) ? 0 : undefined
            // El mensaje enviado (nluFallbackResult.response) es el menú de 3 opciones
            // de nlu-fallback-handler.ts (MENU_OPCIONES: 1-Confirmar/2-Cancelar/3-Otro
            // turno) — marcar la variante para que el handler de
            // 'awaiting_cancel_confirmation' interprete "2" como CANCELAR y no como
            // "mantener" (mapeo del menú clásico de 2 opciones).
            await setFlowState(userPhoneNumber, config.id, {
              type: "awaiting_cancel_confirmation",
              createdAt: new Date().toISOString(),
              turnoIndex: turnoIdx,
              menuVariant: "confirmar_cancelar_otro",
            })
          }
        }

        // Si el handler devolvió una directiva de flujo, establecer estado.
        // Aplica a cualquier intent (reagendar_turno, explicacion_contextual, no_asisti, etc.)
        if (nluFallbackResult.flowStateDirective && appointmentData) {
          const turnoIdx = (appointmentData.turnos && appointmentData.turnos.length > 0) ? 0 : undefined
          const directive = nluFallbackResult.flowStateDirective
          await setFlowState(userPhoneNumber, config.id, {
            type: directive.type,
            createdAt: new Date().toISOString(),
            turnoIndex: turnoIdx,
            ...(directive.type === "awaiting_cancel_confirmation" && directive.postCancelAction
              ? { postCancelAction: directive.postCancelAction }
              : {}),
          })
        }
        
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return
      }

    }
  }

  // ============================================================================
  // NEW: INTERCEPTAR DETECCION INICIAL DE PACIENTE (Sin recordatorio previo)
    // Sprint 9a-c: Nuevo flujo deterministico de deteccion e intake
    // ============================================================================
    if (message.type === "text" || message.type === "interactive") {
      const detectionFlags = await getEffectiveFeatureFlags(config.id)

      // Verificar si debe usar detección de paciente
      const hasPendingReminder = false // TODO: Verificar si hay recordatorio pendiente en el contexto
      const shouldDetect = await shouldUsePatientDetection(userPhoneNumber, config.id, hasPendingReminder)

      // Mensaje predefinido del botón flotante de WhatsApp (público en el sitio de
      // la clínica, public/whatsapp-widget-loader.js): si el texto coincide exacto
      // ya sabemos la intención (agendar turno) sin pasar por OpenAI, así que
      // disparamos la misma detección determinística aunque el flag general
      // directPatientDetection esté apagado para este cliente.
      const isWidgetPresetMessage =
        message.type === "text" && isWhatsAppWidgetPresetMessage(userMessage, config.displayName)

      if ((detectionFlags.directPatientDetection && shouldDetect) || isWidgetPresetMessage) {

        // Primero verificar si ya hay un flujo de detección activo (Sprint 9a, 9b o 9c)
        const detectionActive = await isPatientDetectionFlowActive(userPhoneNumber) ||
                               await isExistingPatientFlowActive(userPhoneNumber) || 
                               await isNewPatientFlowActive(userPhoneNumber)

        // Si hay appointmentContext activo (usuario llegó por template), el paciente ya está
        // identificado — no reiniciar detección aunque la API devuelva pacientes_multiples.
        const existingAppointmentCtx = await getAppointmentContext(userPhoneNumber, config.id)

        // Si el paciente ya fue identificado en esta sesión (p.ej. flujo terminó con "obra social
        // no habilitada" y el usuario responde "Ok"), no reiniciar la detección.
        const alreadyIdentified = await getIdentifiedPatient(userPhoneNumber)

        console.log("[v0] [SPRINT9A] detectionActive:", detectionActive, "existingCtx:", !!existingAppointmentCtx, "alreadyIdentified:", !!alreadyIdentified)
        
        if (!detectionActive && !existingAppointmentCtx && !alreadyIdentified) {
          // No hay flujo activo ni contexto de template, iniciar detección
          // Se pasa config.id (configId para flags/logging) y config.cliente_id (clienteId para API)
          const detectionTemplateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)
          const detectionHasReminder = detectionTemplateSentAt !== null
          const detectionResult = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, userMessage, detectionHasReminder, isWidgetPresetMessage, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)

          console.log("[v0] [SPRINT9A] initializePatientDetection result:", JSON.stringify({ handled: detectionResult.handled, action: detectionResult.action, shouldCallOpenAI: detectionResult.shouldCallOpenAI }))
          
          if (detectionResult.handled) {
            const detectionCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }

            // Bug encontrado 18/8/2026 (caso Irma, tel. 1144062891): este saludo se
            // mandaba con sendWhatsAppInteractive() directo, sin pasar por
            // sendDirectResponse() — por eso WhatsApp lo entregaba bien pero nunca
            // quedaba guardado en el historial (saveConversationMessage/appendToHistory),
            // así que no aparecía en el visor de conversaciones del dashboard.
            // sendDirectResponse ya maneja el envío interactivo con fallback a texto
            // plano internamente, así que no hace falta duplicar esa lógica acá.
            const greetingText = detectionResult.message || ""
            await sendDirectResponse(detectionCtx, greetingText, "initial_detection_pending", detectionResult.buttons)
            return
          }
        } else if (!detectionActive && !existingAppointmentCtx && alreadyIdentified) {
          // El paciente ya fue identificado en esta sesión (cache identified_patient, TTL 1h)
          // pero no hay flujo de detección activo. En vez de delegar a OpenAI (que re-pide DNI
          // e improvisa un menú), re-ejecutamos la detección determinística.
          // initializePatientDetection vuelve a consultar por teléfono, construye el saludo
          // estructurado correcto (incluido el de "sin turnos", Sprint 43) y deja el estado de
          // detección activo para que la siguiente selección (1/2/3) sea interceptada por el
          // bloque isDetectionActive, nunca por OpenAI.
          console.log("[v0] [SPRINT9A] Rehidratando detección de paciente identificado (alreadyIdentified)")

          const rehydrationTemplateSentAt = await getTemplateSentTime(config.cliente_id, userPhoneNumber)
          const rehydrationHasReminder = rehydrationTemplateSentAt !== null
          const detectionResult = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, rehydrationHasReminder, isWidgetPresetMessage, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)

          if (detectionResult.handled && detectionResult.message) {
            const detectionCtx: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }

            // Mismo bug que en la rama de arriba (18/8/2026): usar sendDirectResponse
            // en vez de sendWhatsAppInteractive directo, para que quede guardado en
            // el historial/dashboard.
            await sendDirectResponse(detectionCtx, detectionResult.message, "rehydrated_patient_detection", detectionResult.buttons)
            return
          }
        }
      }
    }

    // ============================================================================
    // INTERCEPTAR FLUJOS ACTIVOS: Detección inicial, Paciente Existente o Nuevo (Sprint 9a-c)
    // ============================================================================
    if (message.type === "text" || message.type === "interactive") {
      // Si hay un booking flow activo (Sprint 6-8), tiene prioridad sobre el flujo de paciente nuevo.
      // El booking flow se procesa más adelante (línea ~2083) con handleBookingSelectionIfPending.
      // Evitamos que new_patient_flow intercepte mensajes que le pertenecen al booking flow.
      const activeBookingState = await getBookingFlowState(userPhoneNumber, config.id)
      const bookingFlowHasActiveStep = !!activeBookingState?.step

      // Verificar si hay algún flujo activo de Sprint 9a, 9b o 9c
      // Si el booking flow tiene un paso activo, excluir new_patient_flow de la intercepción
      const isDetectionActive = await isPatientDetectionFlowActive(userPhoneNumber) ||
                               await isExistingPatientFlowActive(userPhoneNumber) ||
                               (!bookingFlowHasActiveStep && await isNewPatientFlowActive(userPhoneNumber))
      
      if (isDetectionActive) {
        const detectionFlags = await getEffectiveFeatureFlags(config.id)
        
        // Procesar mensaje durante detección
        let detectionResult = null
        
        if (await isPatientDetectionFlowActive(userPhoneNumber)) {
          // Sprint 9a: Flujo de detección inicial (menú principal, desambiguación por DNI, etc.)
          detectionResult = await handlePatientDetectionMessage(userPhoneNumber, userMessage, config.cliente_id)
        } else if (await isExistingPatientFlowActive(userPhoneNumber)) {
          detectionResult = await handleExistingPatientMessage(
            userPhoneNumber,
            userMessage,
            config.cliente_id,
            telefonoParaMensajes(config),
            {
              enableSearchByProfessional: config.enableSearchByProfessional !== false,
              enableSearchBySpecialty: config.enableSearchBySpecialty !== false,
              enableSearchByAnyDoctor: config.enableSearchByAnyDoctor !== false,
              modoMedicoParticular: config.modoMedicoParticular,
            }
          )
        } else if (await isNewPatientFlowActive(userPhoneNumber)) {
          detectionResult = await handleNewPatientMessage(
            userPhoneNumber,
            userMessage,
            config.cliente_id,
            telefonoParaMensajes(config),
            {
              enableSearchByProfessional: config.enableSearchByProfessional !== false,
              enableSearchBySpecialty: config.enableSearchBySpecialty !== false,
              enableSearchByAnyDoctor: config.enableSearchByAnyDoctor !== false,
              modoMedicoParticular: config.modoMedicoParticular,
            }
          )
        }
        
        const detectionCtx: DirectResponseContext = {
          phoneNumberId: value.metadata.phone_number_id,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }

        // ====================================================================
        // PORTAL WEB: PACIENTE QUE NO RECONOCIMOS POR SU TELÉFONO (23/9/2026)
        // ====================================================================
        // El bot está por pedirle el DNI a alguien que no encontró por su
        // número. De ahí salen nueve mensajes: DNI, apellido, nombre, obra
        // social, sede, tipo de búsqueda, profesional, email y confirmación.
        // El portal los reemplaza por dos pantallas.
        //
        // No presupone que sea un paciente nuevo. Que no lo hayamos encontrado
        // por su teléfono sólo significa que ese número no estaba en su ficha
        // —escribió desde el celular de un hijo, cambió de número, la clínica
        // tiene otro cargado—. El portal le pide el DNI y RECIÉN AHÍ decide si
        // ya existe o hay que darlo de alta. Asumir "nuevo" acá crearía fichas
        // duplicadas, que es un desastre silencioso.
        //
        // El token sale sin identidad a propósito: el portal la completa.
        //
        // ── Por qué es una función y no un `if` ───────────────────────────
        //
        // Hay DOS caminos hasta "el paciente pidió un turno", y el primer
        // intento de esto (23/9) falló justamente por eso: se enganchó en la
        // acción `book_appointment_intent` que devuelve el handler, sin ver
        // que whatsapp.tsx detecta la opción del menú por su cuenta más abajo
        // y nunca llega a llamarlo. La intercepción quedó en código muerto y
        // el paciente siguió recibiendo las nueve preguntas.
        //
        // Con los dos llamadores apuntando acá no hay forma de que uno diga
        // una cosa y el otro otra.
        //
        // Sirve para las opciones 1 y 2 del menú. La 2 —"Solicitar turno para
        // un familiar"— recorre exactamente el mismo camino: pedir un DNI,
        // buscarlo, y dar de alta si no aparece. Lo único que cambia es de
        // quién es ese DNI, y eso viaja en la intención para que los textos
        // hablen de la persona correcta. La opción 3 no pasa por acá: una
        // consulta se conversa.
        const derivarTurnoNuevoAlPortal = async (paraFamiliar = false): Promise<boolean> => {
          if (!usaPortal(config)) return false

          const derivado = await derivarAlPortal({
            config,
            phoneNumberId: value.metadata.phone_number_id,
            userPhoneNumber,
            intencion: paraFamiliar ? 'familiar' : 'nuevo_turno',
            origen: 'conversacion',
          })

          if (!derivado) return false

          // El menú queda vivo, por el mismo motivo que en la opción 3: los
          // botones siguen tocables en el chat y el paciente puede volver del
          // portal y elegir otra cosa.
          //
          // El riesgo de dejarlo abierto —que su próximo mensaje se interprete
          // como respuesta a una pregunta que nunca le hicimos— lo cubre el
          // bloque `!selection`: si escribe texto libre, el menú se cierra y el
          // mensaje sigue al pipeline.
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return true
        }

        // Camino A: el handler devolvió la intención ya resuelta.
        if (detectionResult?.action === 'book_appointment_intent') {
          if (await derivarTurnoNuevoAlPortal()) return
          // Si no se pudo derivar, sigue el flujo conversacional de siempre.
        }

        // Acciones especiales del flujo de detección inicial (Sprint 9a) que necesitan clienteId
        if (detectionResult?.action === 'dni_disambiguation_pending') {
          // Paciente ingresó DNI para desambiguar múltiples pacientes
          const dniResult = await handleDNIForMultiplePatients(
            userPhoneNumber, userMessage, config.id, config.cliente_id, config.displayName,
            telefonoParaMensajes(config)
          )
          if (dniResult.handled && dniResult.message) {
            await sendDirectResponse(detectionCtx, dniResult.message, "dni_disambiguation")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
        }

        if (detectionResult?.action === 'contact_intent_pending') {
          // Paciente nuevo seleccionó su intención: turno propio (1), familiar (2) o consulta (3)
          // Detectar selección por número O por texto natural
          const { detectMenuOption, NEW_PATIENT_MENU } = await import('./conversation-state/patient-detection/menu-option-detector')

          let selection: number | null = null

          // Capa 1: número directo
          const numMatch = userMessage.trim().match(/^[1-3]$/)
          if (numMatch) {
            selection = parseInt(numMatch[0], 10)
          } else {
            // Capa 2: detección por texto natural (keywords)
            const menuResult = await detectMenuOption(userMessage, NEW_PATIENT_MENU, userPhoneNumber)
            if (menuResult.detected && menuResult.selectedOption) {
              selection = menuResult.selectedOption
            }
          }

          if (!selection) {
            // No eligió una opción: escribió otra cosa.
            //
            // Antes esto contestaba "respondé con 1, 2 o 3" y cortaba. Con el
            // menú vivo más tiempo (ver abajo), eso pasaría a ser el castigo
            // habitual de quien hace una pregunta legítima justo después del
            // saludo: "¿a qué hora abren?" → "respondé con 1, 2 o 3".
            //
            // Ahora se cierra el menú y el mensaje sigue su camino por el
            // pipeline de siempre, que sabe responder preguntas. La persona
            // preguntó algo: lo peor que podemos hacer es no escucharla.
            await completePatientDetectionFlow(userPhoneNumber, config.id)
            console.log('[WHATSAPP] Menú inicial: texto libre, se cierra el menú y sigue el pipeline')
          } else if (selection === 1) {
            // Camino B, y el que de verdad se usa: acá whatsapp.tsx detecta la
            // opción del menú por su cuenta, sin pasar por el handler. Es el
            // punto exacto donde el bot está por mandar "pasame tu DNI".
            if (await derivarTurnoNuevoAlPortal()) return

            // Opción 1: Solicitar turno → cambiar fase a awaiting_initial_response (pedir DNI)
            await updatePatientDetectionPhase(userPhoneNumber, 'awaiting_initial_response')
            const turnoConfirmMessage = await import('./conversation-state/patient-detection/patient-templates').then(
              m => m.buildTurnoIntentConfirmedMessage()
            )
            await sendDirectResponse(detectionCtx, turnoConfirmMessage, "contact_intent_turno")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          } else if (selection === 2) {
            // Opción 2 al portal, con la marca de que el turno es para otro.
            if (await derivarTurnoNuevoAlPortal(true)) return

            // Opción 2: Turno para un familiar → pedir DNI del familiar
            await updatePatientDetectionPhase(userPhoneNumber, 'awaiting_familiar_dni')
            const familiarDNIMessage = await import('./conversation-state/patient-detection/patient-templates').then(
              m => m.buildFamiliarDNIRequestMessage()
            )
            await sendDirectResponse(detectionCtx, familiarDNIMessage, "contact_intent_familiar")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          } else if (selection === 3) {
            // Opción 3: Consulta — intentar responder con la base de conocimiento
            // institucional antes de derivar (Tarea #42, 31/8/2026). Si no se puede
            // responder con esos datos, comportamiento sin cambios: derivar a teléfono.
            const { answerFromClinicInfo } = await import('./clinic-info/answer')
            const respuestaClinicInfo = await answerFromClinicInfo(config.cliente_id, config.id, userMessage)

            if (respuestaClinicInfo.respondida && respuestaClinicInfo.texto) {
              const clinicInfoMessage = await import('./conversation-state/patient-detection/patient-templates').then(
                m => m.buildClinicInfoAnswerMessage(respuestaClinicInfo.texto!, telefonoParaMensajes(config))
              )
              await sendDirectResponse(detectionCtx, clinicInfoMessage, "contact_intent_consulta_respondida")
            } else {
              const otherInquiryMessage = await import('./conversation-state/patient-detection/patient-templates').then(
                m => m.buildOtherInquiryMessage(telefonoParaMensajes(config), config.displayName)
              )
              await offerHumanOrSendPhone(detectionCtx, config, otherInquiryMessage, "contact_intent_consulta")
            }

            // ── El menú NO se cierra acá (24/9/2026) ────────────────────────
            //
            // Antes esto llamaba a `completePatientDetectionFlow`, que borra el
            // estado de detección. Pero los botones del menú siguen en el chat
            // y se pueden seguir tocando: el paciente elegía "Otra consulta",
            // leía la respuesta, tocaba "Solicitar turno médico" del MISMO
            // mensaje… y el bot le contestaba con el saludo y el menú otra vez,
            // como si recién llegara.
            //
            // El error de fondo: borrábamos lo único que sabe interpretar esos
            // botones, mientras los botones seguían ahí. Un menú que se ve pero
            // ya no se entiende.
            //
            // Ahora el estado queda en `awaiting_contact_intent`, así que tocar
            // otra opción responde directo. Y si en vez de tocar escribe algo,
            // el bloque `!selection` de arriba cierra el menú y deja pasar el
            // mensaje al pipeline: las dos salidas están cubiertas.
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
        }

        // Paciente existente eligió "Solicitar turno para un familiar" (opción 2 del menú sin-turnos)
        if (detectionResult?.action === 'familiar_appointment_intent') {
          // Camino C: el menú del paciente EXISTENTE sin turnos.
          //
          // Es un tercer lugar desde el que se llega a "quiero un turno para
          // otra persona", además de los dos del menú de paciente nuevo. Este
          // se había quedado afuera: el paciente con el portal activo tocaba
          // "Turno para familiar" y el bot le pedía el DNI por WhatsApp, que
          // es justo lo que el portal viene a reemplazar.
          //
          // Por eso las tres entradas llaman a la misma función. Cada vez que
          // aparece una nueva hay que acordarse de esto — y ya van dos veces
          // que me olvido de una.
          if (await derivarTurnoNuevoAlPortal(true)) return

          await updatePatientDetectionPhase(userPhoneNumber, 'awaiting_familiar_dni')
          const familiarDNIMessage = await import('./conversation-state/patient-detection/patient-templates').then(
            m => m.buildFamiliarDNIRequestMessage()
          )
          await sendDirectResponse(detectionCtx, familiarDNIMessage, "familiar_appointment_intent")
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        // Paciente envió "0" (volver) desde el submenú de DNI del familiar
        if (detectionResult?.action === 'familiar_back_to_main') {
          const backMenuResult = await initializePatientDetection(
            userPhoneNumber,
            config.id,
            config.cliente_id,
            config.displayName,
            undefined,
            undefined,
            undefined,
            config.permitirNuevoTurno,
            config.permitirCancelacion,
            telefonoParaMensajes(config)
          ,
            config.clientePortalWeb
          )
          if (backMenuResult?.handled && backMenuResult.message) {
            await sendDirectResponse(detectionCtx, backMenuResult.message, "familiar_back_to_main_menu")
          } else {
            await sendDirectResponse(detectionCtx, 'Volvamos al inicio. ¿En qué puedo ayudarte?', "familiar_back_fallback")
          }
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        // Paciente ingresó el DNI del familiar
        if (detectionResult?.action === 'familiar_dni_pending') {
          // "Volver al menú principal" desde el submenú de DNI del familiar (fallback vía isBackCommand)
          const { isBackCommand } = await import('./conversation-state/shared/back-navigation')
          if (isBackCommand(userMessage)) {
            const mainMenuResult = await initializePatientDetection(
              userPhoneNumber,
              config.id,
              config.cliente_id,
              config.displayName,
              undefined,
              undefined,
              undefined,
              config.permitirNuevoTurno,
              config.permitirCancelacion,
              telefonoParaMensajes(config)
            ,
            config.clientePortalWeb
          )
            if (mainMenuResult?.handled && mainMenuResult.message) {
              await sendDirectResponse(detectionCtx, mainMenuResult.message, "familiar_back_to_main_menu")
            } else {
              await sendDirectResponse(detectionCtx, 'Volvamos al inicio. ¿En qué puedo ayudarte?', "familiar_back_fallback")
            }
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          const dniOnly = userMessage.trim().replace(/[^0-9]/g, '')
          const { ClinicAPI } = await import('./clinic-api')
          const clinicAPI = await ClinicAPI.create(config.cliente_id)
          const patientResponse = await clinicAPI.paciente_dni(dniOnly)

          if (!patientResponse.exito || !patientResponse.datos) {
            // ── Familiar sin ficha: acá SÍ va el enlace (28/10/2026) ────────
            //
            // Es el caso que el portal resuelve mejor que el chat: hay que
            // cargar nombre, apellido, fecha de nacimiento, obra social y
            // email, y eso en un formulario es un minuto y por WhatsApp son
            // seis preguntas.
            if (usaPortal(config)) {
              const derivadoAlta = await derivarAlPortal({
                config,
                phoneNumberId: detectionCtx.phoneNumberId,
                userPhoneNumber,
                intencion: 'familiar',
                origen: 'conversacion',
                // El DNI va, el resto no: es lo único que sabemos del familiar
                // y le ahorra tipearlo de nuevo.
                paciente: { pacienteDNI: dniOnly },
              })
              if (derivadoAlta) {
                await completePatientDetectionFlow(userPhoneNumber, config.id)
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
              // Si no se pudo derivar, sigue el alta por WhatsApp.
            }

            // Familiar NO encontrado → iniciar flujo de paciente nuevo con ese DNI (modo familiar)
            const newPatientResult = await initializeNewPatientFlow(dniOnly, userPhoneNumber, config.cliente_id, true, userMessage, 'whatsapp', config.permitirNuevoTurno, telefonoParaMensajes(config))
            if (newPatientResult?.handled && newPatientResult.message) {
              await sendExistingPatientResult(detectionCtx, newPatientResult, "familiar_new_patient")
              await completePatientDetectionFlow(userPhoneNumber, config.id)
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
          } else {
            // Familiar encontrado → iniciar flujo de paciente existente
            const patientData = patientResponse.datos
            let familiar: any = null
            if (patientData.paciente) {
              familiar = patientData.paciente
            } else if (Array.isArray(patientData) && patientData.length > 0) {
              familiar = patientData[0]
            } else {
              familiar = patientData
            }

            const familiarId = familiar.paciente_id || familiar.Id || familiar.id || ''
            const familiarName = familiar.nombre || `${(familiar.Nombres || familiar.nombres || '').trim()} ${(familiar.Apellido || familiar.apellido || '').trim()}`.trim()
            const familiarDNI = (familiar.Nrodoc || familiar.dni || dniOnly).toString()
            const familiarEmail = (() => {
              const raw = (familiar.Mail || familiar.mail || familiar.Email || familiar.email || '').trim()
              return raw === '-' || raw === 'NO USA' ? '' : raw
            })()
            const familiarCelular = (familiar.Celular || familiar.celular || familiar.Telefono || familiar.telefono || '').trim()
            const familiarObraSocialId = (familiar.Deudor_Id || familiar.deudor_id || '').toString().trim()
            const familiarObraSocialNombre = (familiar.Deudor_Nombre || familiar.deudor_nombre || '').toString().trim()

            // ── Con la ficha del familiar en la mano (28/10/2026) ──────────
            //
            // Éste es el punto donde sabemos quién se va a atender y con qué
            // cobertura, y es por eso el único lugar donde se puede decidir
            // bien. Dos desenlaces antes de seguir:
            //
            //  · su obra social no saca turnos online → se responde ACÁ, en el
            //    chat. Antes esto terminaba en un enlace cuyo único contenido
            //    era ese mismo aviso, del otro lado de WhatsApp.
            //  · puede sacar turno → va el enlace, con sus datos ya cargados,
            //    así no escribe el DNI por segunda vez.
            const bloqueadaFamiliar = familiarObraSocialNombre && config.cliente_id
              ? await estaBloqueadaLaObraSocial(
                  config.cliente_id,
                  familiarObraSocialNombre,
                  familiarObraSocialId || undefined,
                ).catch(() => undefined)
              : undefined

            if (bloqueadaFamiliar === true) {
              const { textoObraSocialBloqueada } = await import(
                './conversation-state/patient-detection/patient-templates'
              )
              const aviso = textoObraSocialBloqueada({
                nombre: familiarObraSocialNombre,
                telefonoDerivacion: telefonoParaMensajes(config),
              })
              await sendDirectResponse(detectionCtx, aviso, 'familiar_obra_social_bloqueada')
              await completePatientDetectionFlow(userPhoneNumber, config.id)
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (usaPortal(config)) {
              const derivadoFamiliar = await derivarAlPortal({
                config,
                phoneNumberId: detectionCtx.phoneNumberId,
                userPhoneNumber,
                intencion: 'familiar',
                origen: 'conversacion',
                paciente: {
                  pacienteId: familiarId || undefined,
                  pacienteNombre: familiarName || undefined,
                  pacienteNombres: (familiar.Nombres || familiar.nombres || '').trim() || undefined,
                  pacienteApellido: (familiar.Apellido || familiar.apellido || '').trim() || undefined,
                  pacienteEmail: familiarEmail || undefined,
                  pacienteDNI: familiarDNI,
                  obraSocialId: familiarObraSocialId || undefined,
                  obraSocialNombre: familiarObraSocialNombre || undefined,
                },
              })
              if (derivadoFamiliar) {
                await completePatientDetectionFlow(userPhoneNumber, config.id)
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
              // Si no se pudo derivar, sigue el flujo conversacional de siempre.
            }

            const existingResult = await initializeExistingPatientFlow(
              userPhoneNumber,
              familiarId,
              familiarName,
              familiarDNI,
              familiarEmail || undefined,
              config.cliente_id,
              {
                patientFirstName: (familiar.Nombres || familiar.nombres || '').trim(),
                patientLastName: (familiar.Apellido || familiar.apellido || '').trim(),
                patientCelular: familiarCelular,
                obraSocialId: familiarObraSocialId,
                obraSocialNombre: familiarObraSocialNombre,
              },
              telefonoParaMensajes(config),
              userMessage,
              'whatsapp',
              config.permitirNuevoTurno
            )
            if (existingResult?.handled && existingResult.message) {
              await sendExistingPatientResult(detectionCtx, existingResult, "familiar_existing_patient")
              await completePatientDetectionFlow(userPhoneNumber, config.id)
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
          }
        }

        if (detectionResult?.action === 'new_patient_dni_pending') {
          // Paciente escribió su DNI luego de que la búsqueda por teléfono no lo
          // encontró (ej: está escribiendo desde un número distinto al que tiene
          // cargado en la ficha). Antes de darlo de alta como nuevo, revalidamos
          // el DNI contra get_paciente — si SÍ existe, es un paciente existente
          // contactando desde otro teléfono, no uno nuevo.
          const dniOnly = userMessage.trim().replace(/[^0-9]/g, '')
          const { ClinicAPI: ClinicAPIDni } = await import('./clinic-api')
          const clinicAPIDni = await ClinicAPIDni.create(config.cliente_id)
          const dniPatientResponse = await clinicAPIDni.paciente_dni(dniOnly)

          if (dniPatientResponse.exito && dniPatientResponse.datos) {
            // Encontrado por DNI → es un paciente existente, aunque el teléfono no matcheaba
            const patientData = dniPatientResponse.datos
            let paciente: any = null
            if (patientData.paciente) {
              paciente = patientData.paciente
            } else if (Array.isArray(patientData) && patientData.length > 0) {
              paciente = patientData[0]
            } else {
              paciente = patientData
            }

            const pacienteId = paciente.paciente_id || paciente.Id || paciente.id || ''
            const pacienteName = paciente.nombre || `${(paciente.Nombres || paciente.nombres || '').trim()} ${(paciente.Apellido || paciente.apellido || '').trim()}`.trim()
            const pacienteDNI = (paciente.Nrodoc || paciente.dni || dniOnly).toString()
            const pacienteEmail = (() => {
              const raw = (paciente.Mail || paciente.mail || paciente.Email || paciente.email || '').trim()
              return raw === '-' || raw === 'NO USA' ? '' : raw
            })()
            const pacienteCelular = (paciente.Celular || paciente.celular || paciente.Telefono || paciente.telefono || '').trim()
            const pacienteObraSocialId = (paciente.Deudor_Id || paciente.deudor_id || '').toString().trim()
            const pacienteObraSocialNombre = (paciente.Deudor_Nombre || paciente.deudor_nombre || '').toString().trim()

            const existingFromOtherPhoneResult = await initializeExistingPatientFlow(
              userPhoneNumber,
              pacienteId,
              pacienteName,
              pacienteDNI,
              pacienteEmail || undefined,
              config.cliente_id,
              {
                patientFirstName: (paciente.Nombres || paciente.nombres || '').trim(),
                patientLastName: (paciente.Apellido || paciente.apellido || '').trim(),
                patientCelular: pacienteCelular,
                obraSocialId: pacienteObraSocialId,
                obraSocialNombre: pacienteObraSocialNombre,
              },
              telefonoParaMensajes(config),
              userMessage,
              'whatsapp',
              config.permitirNuevoTurno
            )
            if (existingFromOtherPhoneResult?.handled && existingFromOtherPhoneResult.message) {
              await sendExistingPatientResult(detectionCtx, existingFromOtherPhoneResult, "existing_patient_other_phone")
              await completePatientDetectionFlow(userPhoneNumber, config.id)
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
          } else {
            // No encontrado tampoco por DNI → recién ahí es efectivamente un paciente nuevo
            const newPatientResult = await initializeNewPatientFlow(dniOnly, userPhoneNumber, config.cliente_id, false, userMessage, 'whatsapp', config.permitirNuevoTurno, telefonoParaMensajes(config))
            if (newPatientResult?.handled && newPatientResult.message) {
              await sendExistingPatientResult(detectionCtx, newPatientResult, "new_patient_flow")
              await completePatientDetectionFlow(userPhoneNumber, config.id)
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
          }
        }

        // "Volver al menú principal": el usuario eligió volver desde el primer paso de un
        // flujo de reserva. El flujo ya limpió su propio estado; re-iniciamos la detección
        // para volver a mostrar el menú principal (saludo con turnos / opciones).
        if (detectionResult?.action === 'go_back_to_menu') {
          // El paciente eligió "0- Volver al menú anterior" desde el menú post-confirmación.
          // El handler ya limpió postActionContext y generó el menú completo.
          if (detectionResult.message) {
            await sendDirectResponse(detectionCtx, detectionResult.message, "go_back_to_menu")
          }
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        if (detectionResult?.action === 'back_to_main_menu') {
          const mainMenuResult = await initializePatientDetection(
            userPhoneNumber,
            config.id,
            config.cliente_id,
            config.displayName,
            undefined,
            undefined,
            undefined,
            config.permitirNuevoTurno,
            config.permitirCancelacion,
            telefonoParaMensajes(config)
          ,
            config.clientePortalWeb
          )
          if (mainMenuResult?.handled && mainMenuResult.message) {
            await sendDirectResponse(detectionCtx, mainMenuResult.message, "back_to_main_menu")
          } else {
            await sendDirectResponse(
              detectionCtx,
              'Volvamos al inicio. ¿En qué puedo ayudarte?',
              "back_to_main_menu_fallback"
            )
          }
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        if (detectionResult?.handled) {
          if (detectionResult.message) {
            const _dr = detectionResult as any
            await sendExistingPatientResult(detectionCtx, {
              message: detectionResult.message,
              action: _dr.action,
              sedesListRows: _dr.sedesListRows,
              searchTypeButtons: _dr.searchTypeButtons,
              turnosButtons: _dr.turnosButtons,
              confirmationButtons: _dr.confirmationButtons,
              atrasButton: _dr.atrasButton,
              modifyMenuRows: _dr.modifyMenuRows,
            }, "detection_flow")
          }

          // Cuando el paciente seleccionó una opción del menú inicial, derivar al flujo correcto
          // Type guard: solo PatientDetectionResult tiene action
          if ('action' in detectionResult && detectionResult.action && 'patientInfo' in detectionResult && detectionResult.patientInfo) {
            const patientInfo = detectionResult.patientInfo

            if (detectionResult.action === 'other_inquiry_intent') {
              // Paciente existente sin turnos eligió "Realizar otra consulta" → intentar
              // responder con la base de conocimiento institucional antes de derivar
              // (Tarea #42, 31/8/2026). answerFromClinicInfo ya registra las métricas
              // (respondida / sin datos) — no duplicar el conteo acá.
              const { answerFromClinicInfo } = await import('./clinic-info/answer')
              const respuestaClinicInfo = await answerFromClinicInfo(config.cliente_id, config.id, userMessage)

              if (respuestaClinicInfo.respondida && respuestaClinicInfo.texto) {
                const clinicInfoMessage = await import('./conversation-state/patient-detection/patient-templates').then(
                  m => m.buildClinicInfoAnswerMessage(respuestaClinicInfo.texto!, telefonoParaMensajes(config))
                )
                await sendDirectResponse(detectionCtx, clinicInfoMessage, "other_inquiry_respondida_clinic_info")
              } else {
                const otherInquiryMessage = await import('./conversation-state/patient-detection/patient-templates').then(
                  m => m.buildOtherInquiryMessage(telefonoParaMensajes(config), config.displayName)
                )
                await offerHumanOrSendPhone(detectionCtx, config, otherInquiryMessage, "other_inquiry_existing_patient")
              }
              await completePatientDetectionFlow(userPhoneNumber, config.id)
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (detectionResult.action === 'book_new_appointment' || detectionResult.action === 'other_inquiry') {
              // PORTAL WEB (22/9/2026): el camino más caro de todos — siete a
              // once mensajes hasta reservar — se reemplaza por uno solo con un
              // enlace. Se intercepta acá, con el paciente ya identificado, para
              // que el portal no tenga que volver a preguntarle quién es.
              //
              // Sólo para 'book_new_appointment': 'other_inquiry' es una
              // consulta, y una consulta se conversa.
              if (detectionResult.action === 'book_new_appointment' && usaPortal(config)) {
                // `patientInfo` es una unión que TypeScript no estrecha en este
                // punto del archivo; el código de abajo lee los mismos campos y
                // arrastra el mismo error desde antes. Se acota acá en vez de
                // sumar tres errores más al conteo.
                const info = patientInfo as {
                  patientId?: string
                  patientName?: string
                  patientDNI?: string
                  obraSocialId?: string
                }

                const derivado = await derivarAlPortal({
                  config,
                  phoneNumberId: value.metadata.phone_number_id,
                  userPhoneNumber,
                  intencion: 'nuevo_turno',
                  origen: 'conversacion',
                  paciente: {
                    pacienteId: info.patientId,
                    pacienteNombre: info.patientName,
                    pacienteDNI: info.patientDNI,
                    obraSocialId: info.obraSocialId,
                  },
                })
                if (derivado) {
                  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                  return
                }
                // Si no se pudo derivar, sigue el flujo de siempre.
              }

              // Verificar si ya hay un flujo de paciente existente activo y más avanzado
              const existingPhase = await getExistingPatientFlowPhase(userPhoneNumber)
              
              // Fases m��s avanzadas que awaiting_sede (ya pasaron la selección de sede)
              const advancedPhases = [
                'awaiting_search_type', 'awaiting_professional_name', 'awaiting_especialidad',
                'awaiting_turno_selection', 'awaiting_email', 'awaiting_confirmation'
              ]
              
              if (existingPhase && advancedPhases.includes(existingPhase)) {
                // Ya hay un flujo activo más avanzado - procesar el mensaje "1" en ese contexto
                const existingResult = await handleExistingPatientMessage(
                  userPhoneNumber,
                  userMessage,
                  config.cliente_id,
                  telefonoParaMensajes(config),
                  {
                    enableSearchByProfessional: config.enableSearchByProfessional !== false,
                    enableSearchBySpecialty: config.enableSearchBySpecialty !== false,
                    enableSearchByAnyDoctor: config.enableSearchByAnyDoctor !== false,
                    modoMedicoParticular: config.modoMedicoParticular,
                  }
                )
                if (existingResult?.handled && existingResult.message) {
                  await sendExistingPatientResult(detectionCtx, existingResult, "existing_patient_flow")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }

              // Derivar a flujo de paciente existente para reservar turno
              const existingResult = await initializeExistingPatientFlow(
                userPhoneNumber,
                patientInfo.patientId || '',
                patientInfo.patientName || '',
                '', // DNI vendrá del estado de detección
                undefined, // Email será ingresado por el usuario
                config.cliente_id,
                // No pasar additionalPatientData - serán recuperados del estado de detección en initializeExistingPatientFlow
                undefined,
                telefonoParaMensajes(config),
                userMessage, // Para entity extraction del mensaje que disparó el flujo
                'whatsapp',
                config.permitirNuevoTurno
              )
              if (existingResult?.handled && existingResult.message) {
                await sendExistingPatientResult(detectionCtx, existingResult, "existing_patient_flow")
              }

              // Limpiar estado de detección DESPUÉS de inicializar el flujo
              await completePatientDetectionFlow(userPhoneNumber, config.id)
            } else if (
              (detectionResult.action === 'cancel_appointment' || detectionResult.action === 'cancel_and_book_new_appointment') &&
              config.permitirCancelacion === false
            ) {
              // Restricción por configuración del cliente (WhatsAppConfig.permitirCancelacion,
              // default true). Ambas variantes empiezan cancelando el turno.
              await sendDirectResponse(
                detectionCtx,
                `Actualmente no es posible cancelar turnos por este medio.\n\n` +
                  fraseDerivacion('Para cancelar tu turno, por favor contactanos', telefonoParaMensajes(config)),
                "cancelacion-no-permitida",
              )
            } else if (detectionResult.action === 'confirm_appointment' || detectionResult.action === 'cancel_appointment' || detectionResult.action === 'cancel_and_book_new_appointment') {
              // Sprint 9a: Manejar confirmación/cancelación directamente con los turnos del paciente detectado
              // 'cancel_and_book_new_appointment' = el paciente quiere solicitar otro turno teniendo uno activo:
              // primero debe cancelar (doble confirmación) y luego inicia el flujo de reserva nueva.

              // Verificar que tenemos turnos del paciente
              if (patientInfo?.turnos && patientInfo.turnos.length > 0) {
                const turno = patientInfo.turnos[0] // Primer turno (referencia para sede_id global)

                // Convertir los turnos del flujo de detección al formato ChatbotData.
                // El DNI y apellido provienen del estado de detección (necesarios para el
                // payload del proxy de cancelación: "al menos teléfono o DNI del paciente").
                const chatbotData: ChatbotData = {
                  paciente: {
                    nombres: patientInfo.patientFirstName || patientInfo.patientName || 'Paciente',
                    apellido: patientInfo.patientLastName || '',
                    dni: patientInfo.patientDNI || '',
                    telefono: userPhoneNumber,
                    // Obra social del paciente identificado (Deudor_Id/Nombre del proxy),
                    // necesaria para el resumen de confirmación y para enviar Deudor_Id
                    // al sistema externo al reservar el turno reagendado.
                    obra_social_id: patientInfo.obraSocialId,
                    obra_social_nombre: patientInfo.obraSocialNombre,
                  },
                  turnos: patientInfo.turnos.map((t: any): ChatbotDataTurno => ({
                    fecha: t.Fecha || t.fecha,
                    fecha_formateada: t.Fecha || t.fecha,
                    hora: t.Hora || t.hora,
                    hora_formateada: (t.Hora || t.hora || '').substring(0, 5),
                    profesional: t.Profesional_Nombre || t.profesional || '',
                    profesional_id: t.Profesional_Id || t.profesional_id || '',
                    sede: t.Centro_Nombre || t.sede || '',
                    sede_id: t.Sede_Id || t.sede_id || '',
                    direccion: t.Direccion || t.direccion || '',
                    agenda_id: t.Agenda_Id || t.agenda_id || '',
                    admite_reagendamiento: t.admite_reagendamiento || false,
                    tipo: t.Motivo_Nombre || t.tipo || 'consulta',
                    estado: t.Estado || t.estado || '',
                  })),
                  cantidad_turnos: patientInfo.turnos.length,
                  sede_id: turno.Sede_Id || turno.sede_id || '',
                  clinica: config.displayName || 'Clínica',
                  tipo_mensaje: 'user_initiated',
                }

                // Guardar el contexto para que el flujo de confirmación/cancelación lo use
                await saveAppointmentContext(userPhoneNumber, config.id, chatbotData)

                // Si el paciente tiene MÁS DE UN turno, primero debe elegir sobre cuál operar,
                // SALVO que todos sean en la misma fecha: el backend los confirma/cancela juntos.
                const allSameDateDetect = patientInfo.turnos.every(
                  (t: any) => (t.Fecha || t.fecha) === (patientInfo.turnos[0].Fecha || patientInfo.turnos[0].fecha)
                )
                if (patientInfo.turnos.length > 1 && !allSameDateDetect) {
                  await setFlowState(userPhoneNumber, config.id, {
                    type: 'awaiting_turno_selection',
                    createdAt: new Date().toISOString(),
                    pendingAction: detectionResult.action as
                      | 'confirm_appointment'
                      | 'cancel_appointment'
                      | 'cancel_and_book_new_appointment',
                  })
                  const selectionMsg = buildTurnoSelectionMessage(
                    chatbotData,
                    detectionResult.action as
                      | 'confirm_appointment'
                      | 'cancel_appointment'
                      | 'cancel_and_book_new_appointment'
                  )
                  await sendDirectResponse(detectionCtx, selectionMsg, "turno_selection")
                } else if (detectionResult.action === 'confirm_appointment') {
                  // Un solo turno: confirmar asistencia. Primero impactar en el sistema externo (proxy).
                  const resultadoConfirmDetect = await confirmarTurnoEnProxy(config, chatbotData, 0, userPhoneNumber)

                  if (resultadoConfirmDetect.exito) {
                    const confirmMsg = buildConfirmationMessage(chatbotData, 0)
                    await sendDirectResponse(detectionCtx, confirmMsg, "confirm_flow")

                    // Marcar TODOS los turnos como confirmados (el backend los confirma juntos)
                    const updatedTurnosDetect = (chatbotData.turnos || []).map((t: any) => ({
                      ...t, Estado: 'Confirmado', estado: 'Confirmado'
                    }))
                    const menuAfterDetect = await returnPatientToMenu(userPhoneNumber, updatedTurnosDetect, 'just_confirmed')
                    if (menuAfterDetect) await sendDirectResponse(detectionCtx, menuAfterDetect, "return_to_menu")
                  } else {
                    await sendDirectResponse(
                      detectionCtx,
                      mensajeFalloConfirmacion(resultadoConfirmDetect.motivo ?? "falla_tecnica", telefonoParaMensajes(config)),
                      "confirm_flow_error"
                    )
                  }
                } else {
                  // Un solo turno, cancelación (o cancelar+solicitar nuevo): mostrar doble confirmación
                  const wantsBookNew = detectionResult.action === 'cancel_and_book_new_appointment'

                  // ── "Cancelar y solicitar uno nuevo" se hace en el portal ──────
                  //
                  // Es el flujo más caro del chat: doble confirmación, cancelación,
                  // "¿querés reagendar?", y después todo el armado del turno nuevo
                  // —sede, especialidad, profesional, día, horario—. Cada paso es un
                  // mensaje que se paga desde el 1/10.
                  //
                  // En el portal es una pantalla. Y la cancelación del turno viejo no
                  // se pierde: `gestionar` la hace al reservar, porque el enlace se
                  // emite con intención `cancelar` y `reemplazaElTurnoPrevio` la
                  // cubre.
                  //
                  // Si la derivación falla —sin APP_URL, sin Redis, sin switch— sigue
                  // el camino conversacional de abajo. Un paciente atendido por el
                  // camino caro es mucho mejor que un paciente sin respuesta.
                  if (wantsBookNew && usaPortal(config)) {
                    const derivadoAlPortal = await derivarAlPortal({
                      config,
                      phoneNumberId: value.metadata.phone_number_id,
                      userPhoneNumber,
                      intencion: 'cancelar',
                      origen: 'conversacion',
                      paciente: datosDesdeElContexto(chatbotData),
                    })
                    if (derivadoAlPortal) {
                      await completePatientDetectionFlow(userPhoneNumber, config.id)
                      return
                    }
                  }

                  // Setear estado de flujo para esperar confirmación.
                  // Si el paciente eligió "cancelar y solicitar uno nuevo", marcamos postCancelAction
                  // para que tras la cancelaci��n exitosa se inicie el flujo de reserva nueva.
                  await setFlowState(userPhoneNumber, config.id, {
                    type: 'awaiting_cancel_confirmation',
                    createdAt: new Date().toISOString(),
                    turnoIndex: 0,
                    ...(wantsBookNew ? { postCancelAction: 'book_new' as const } : {}),
                  })

                  // ── La doble confirmación vuelve para cancelar (29/9/2026) ─────
                  //
                  // El 25/9 se había sacado en los clientes del portal, para ahorrar
                  // los dos mensajes que cuesta —el "¿estás seguro?" y la respuesta—.
                  // Se repone, y conviene dejar por qué, porque el ahorro era real.
                  //
                  // El argumento para sacarla era que quien responde "1" a un menú que
                  // dice "Cancelar el turno médico" hizo un acto deliberado. Cierto
                  // para el que responde un número. Pero a esta misma acción se llega
                  // también por texto libre: el clasificador manda acá cosas como "no
                  // voy a poder ir" o "no llego", y ahí la certeza no es la misma.
                  // Sin red, una frase mal interpretada cancela un turno médico y no
                  // hay vuelta atrás: el horario se libera y lo toma otro.
                  //
                  // Dos mensajes es un precio bajo para eso. La cancelación es la
                  // única acción de todo el sistema que destruye algo que el paciente
                  // no puede recuperar solo.
                  //
                  // "Cancelar y solicitar uno nuevo" no pasa por acá: ése se va al
                  // portal unos renglones más arriba, donde la confirmación es una
                  // pantalla y no cuesta nada.

                  // Construir y enviar mensaje de doble confirmación
                  const doubleConfirmMsg = buildCancelDoubleConfirmMessage(
                    chatbotData,
                    0,
                    wantsBookNew ? 'book_new' : undefined,
                  )
                  await sendDirectResponse(
                    detectionCtx,
                    doubleConfirmMsg,
                    "cancel_flow",
                    wantsBookNew ? CANCEL_TO_REBOOK_BUTTONS : CANCEL_CONFIRM_BUTTONS,
                  )
                }
              } else {
                // Sin turnos - no debería pasar, pero por seguridad derivar a OpenAI
              }
            }
          }

          // Si el flujo completó (Sprint 9b/9c), limpiar
          if (detectionResult.flowCompleted) {
            await clearExistingPatientFlow(userPhoneNumber)
            await clearNewPatientFlow(userPhoneNumber, config.id)
          }

          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }
      }
    }

    // ============================================================================
    // INTERCEPTAR FLUJO DE RESERVA (Sprint 6-8: Paciente Nuevo/Existente)
    // Si hay un booking flow activo con selección numérica, resolver directamente
    // ============================================================================
    if (message.type === "text" || message.type === "interactive") {
      const bookingFlags = await getEffectiveFeatureFlags(config.id)
      if (bookingFlags.directBookingFlow) {
        const bookingResult = await handleBookingSelectionIfPending(userMessage, userPhoneNumber, config.id)
        if (bookingResult.handled) {
          const bookingLogger = createConversationLogger(userPhoneNumber, config.id, "booking-flow")
          const bookingCtx: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }

          if (bookingResult.type === "invalid_selection") {
            bookingLogger.warn("Seleccion fuera de rango en booking flow", { userMessage })
            await sendDirectResponse(bookingCtx, bookingResult.errorMessage, "booking-flow")
            return
          }

          if (bookingResult.type === "valid_turno") {
            // Turno seleccionado: mostrar confirmación directamente
            bookingLogger.info("Turno seleccionado correctamente via backend (sin off-by-one)", {
              turnoId: bookingResult.turno.idTurno,
              hora: bookingResult.turno.hora,
            })
            await sendDirectResponse(bookingCtx, bookingResult.confirmationMessage, "booking-flow")
            return
          }

          if (bookingResult.type === "valid_selection") {
            // Selección de obra social / sede / profesional / especialidad
            bookingLogger.info("Seleccion valida en booking flow", {
              step: bookingResult.nextStep,
            })

            // Cuando se transiciona a awaiting_sede_selection, las sedes NO están
            // guardadas en el estado del booking flow. Las buscamos ahora, las
            // persistimos en el estado y las incluimos en el mensaje.
            if (bookingResult.nextStep === "awaiting_sede_selection") {
              try {
                const sedesResult = await fetchSedes(config.cliente_id)
                if (sedesResult.success && sedesResult.sedes && sedesResult.sedes.length > 0) {
                  const sedesMapped = sedesResult.sedes.map(s => ({
                    numero: s.numero,
                    id: s.id,
                    nombre: s.nombre,
                    domicilio: s.domicilio,
                    localidad: s.localidad,
                    provincia: s.provincia,
                  }))
                  const currentBookingState = await getBookingFlowState(userPhoneNumber, config.id)
                  if (currentBookingState) {
                    await setBookingFlowState(userPhoneNumber, config.id, {
                      ...currentBookingState,
                      sedeOptions: sedesMapped,
                    })
                  }
                  // Intentar enviar como lista interactiva (soporta hasta 10 sedes)
                  try {
                    const listRows = sedesResult.sedes.map(s => ({
                      id: String(s.numero),
                      title: s.nombre.substring(0, 24),
                      description: [s.domicilio, s.localidad].filter(Boolean).join(', ').substring(0, 72),
                    }))
                    // Cuerpo completo: confirmación de obra social + lista numerada + instrucción híbrida
                    const listBody = `${bookingResult.confirmationMessage}\n\n${buildSedesMessage(sedesResult.sedes)}`
                    await sendWhatsAppList(
                      value.metadata.phone_number_id,
                      config.accessToken,
                      userPhoneNumber,
                      listBody,
                      "Ver sedes",
                      listRows,
                      "Sedes disponibles",
                    )
                    // Bug encontrado 18/8/2026 (mismo patrón que el saludo de Sprint9A):
                    // sendWhatsAppList() no pasa por sendDirectResponse, así que sin este
                    // guardado explícito el mensaje nunca quedaba en el historial ni en
                    // el visor de conversaciones del dashboard.
                    await saveConversationMessage({ id: nanoid(), role: "assistant", content: listBody, timestamp: new Date().toISOString(), phoneNumber: userPhoneNumber, configId: config.id })
                    appendToHistory(userPhoneNumber, { role: 'bot', text: listBody, timestamp: Date.now() }).catch(() => {})
                    await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                  } catch (listErr) {
                    // Fallback a texto plano con lista numerada
                    bookingLogger.warn("List message failed, fallback to text", listErr as Error)
                    const sedeListMsg = `${bookingResult.confirmationMessage}\n\n${buildSedesMessage(sedesResult.sedes)}`
                    await sendDirectResponse(bookingCtx, sedeListMsg, "booking-flow")
                  }
                  return
                }
              } catch (err) {
                bookingLogger.warn("Error prefetching sedes for booking flow", err as Error)
              }
            }

            // Cuando se transiciona a awaiting_search_type_selection, enviar con Reply Buttons
            // Bug encontrado 18/8/2026 (mismo patrón que el saludo de Sprint9A): este
            // mensaje se mandaba con sendWhatsAppInteractive() directo y, si el envío
            // funcionaba, cortaba con `return` sin pasar por sendDirectResponse — así
            // que nunca quedaba guardado en el historial ni visible en el dashboard.
            // sendDirectResponse ya maneja interactive + fallback a texto internamente.
            if (bookingResult.nextStep === "awaiting_search_type_selection") {
              await sendDirectResponse(bookingCtx, bookingResult.confirmationMessage, "booking-flow", [
                { id: "1", title: "Médico particular" },
                { id: "2", title: "Por especialidad" },
                { id: "3", title: "Cualquier médico" },
              ])
              return
            }

            await sendDirectResponse(bookingCtx, bookingResult.confirmationMessage, "booking-flow")
            return
          }

          if (bookingResult.type === "search_type_selected") {
            // Tipo de búsqueda seleccionado - si requiere mensaje directo (médico particular), enviarlo
            // Para especialidad y cualquier médico, OpenAI continúa con el contexto inyectado
            if (bookingResult.nextMessage) {
              bookingLogger.info("Tipo busqueda seleccionado con mensaje directo", {
                searchType: bookingResult.searchType,
              })
              await sendDirectResponse(bookingCtx, bookingResult.nextMessage, "booking-flow")
              return
            }
            // Sin mensaje directo: dejar caer a OpenAI con contexto inyectado
            bookingLogger.info("Tipo busqueda seleccionado, continuando a OpenAI con contexto", {
              searchType: bookingResult.searchType,
            })
            // Continua al enqueue con contexto enriquecido
          }

          // ------------------------------------------------------------------
          // Nuevos tipos: manejo de texto libre en awaiting_turno_selection
          // ------------------------------------------------------------------

          if (bookingResult.type === "turno_filtered") {
            bookingLogger.info("Lista de turnos filtrada, re-mostrando")
            await sendDirectResponse(bookingCtx, bookingResult.message, "booking-flow-filter")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          if (bookingResult.type === "no_filter_results") {
            bookingLogger.info("Filtro sin resultados", { filterDesc: bookingResult.filterDesc })
            // Re-mostrar lista completa con mensaje informativo
            const currentBookingState = await getBookingFlowState(userPhoneNumber, config.id)
            const fullOptions = currentBookingState?.fullTurnoOptions ?? currentBookingState?.turnoOptions ?? []
            const { buildNoFilterResultsMessage } = await import("./conversation-state/booking-turno-filter")
            const noResultsMsg = buildNoFilterResultsMessage(
              bookingResult.filterDesc,
              fullOptions,
              config.displayName
            )
            await sendDirectResponse(bookingCtx, noResultsMsg, "booking-flow-filter")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          if (bookingResult.type === "turno_selection_clarify") {
            bookingLogger.info("NLU solicita aclaración para selección de turno")
            await sendDirectResponse(bookingCtx, bookingResult.clarificationMessage, "booking-flow-clarify")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          if (bookingResult.type === "turno_selection_question") {
            bookingLogger.info("Consulta intercalada en selección de turno respondida")
            await sendDirectResponse(bookingCtx, bookingResult.response, "booking-flow-question")
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          if (bookingResult.type === "booking_exit_flow") {
            bookingLogger.info("Usuario salió del flujo de reserva")
            const currentBookingState2 = await getBookingFlowState(userPhoneNumber, config.id)
            if (currentBookingState2) {
              await setBookingFlowState(userPhoneNumber, config.id, {
                ...currentBookingState2,
                step: null,
              })
            }
            await sendDirectResponse(
              bookingCtx,
              "Entendido. Podés retomar el agendamiento cuando lo necesites. ¿En qué más te puedo ayudar?",
              "booking-flow-exit"
            )
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }

          if (bookingResult.type === "needs_new_date_search") {
            bookingLogger.info("Nueva búsqueda de turnos por fechas", {
              fechaDesde: bookingResult.fechaDesde,
              fechaHasta: bookingResult.fechaHasta,
              description: bookingResult.description,
            })
            try {
              const currentBookingStateForSearch = await getBookingFlowState(userPhoneNumber, config.id)
              const searchResult = await obtenerTurnos(
                config.cliente_id,
                bookingResult.fechaDesde,
                bookingResult.fechaHasta,
                currentBookingStateForSearch?.profesionalId,
                undefined,
                false,
                currentBookingStateForSearch?.sedeId,
                currentBookingStateForSearch?.especialidadId,
                currentBookingStateForSearch?.obraSocialId,
              )

              let newOptions = mapApiTurnosToOptions(searchResult.datos ?? searchResult)

              if (newOptions.length === 0 && currentBookingStateForSearch) {
                // Sin resultados: conservar lista anterior y avisar
                const noResultMsg = `No encontré turnos disponibles para ${bookingResult.description}.\n\n¿Querés intentar con otras fechas o elegir de la lista anterior?`
                await sendDirectResponse(bookingCtx, noResultMsg, "booking-flow-new-search")
              } else {
                // Guardar nuevas opciones en state
                if (currentBookingStateForSearch) {
                  await setBookingFlowState(userPhoneNumber, config.id, {
                    ...currentBookingStateForSearch,
                    step: "awaiting_turno_selection",
                    turnoOptions: newOptions,
                    fullTurnoOptions: currentBookingStateForSearch.fullTurnoOptions ?? currentBookingStateForSearch.turnoOptions,
                  })
                }
                const newListMsg = buildNewDateSearchTurnoListMessage(
                  newOptions,
                  bookingResult.description,
                  config.displayName
                )
                await sendDirectResponse(bookingCtx, newListMsg, "booking-flow-new-search")
              }
            } catch (searchErr) {
              bookingLogger.error("Error en nueva búsqueda de turnos por fechas", searchErr as Error)
              await sendDirectResponse(bookingCtx, "Hubo un problema al buscar turnos. Por favor intentá de nuevo.", "booking-flow-new-search-error")
            }
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
        }
      }
    }

    // ============================================================================
    // INTERCEPTAR SELECCION DE TURNO (Sprint 4: Selección de Turnos por Número)
    // Si hay un estado awaiting_turn_selection activo, resolver directamente
    // ============================================================================
    if (message.type === "text" || message.type === "interactive") {
      const turnFlags = await getEffectiveFeatureFlags(config.id)
      if (turnFlags.directTurnSelection) {
        const turnResult = await handleTurnSelectionIfPending(userMessage, userPhoneNumber, config.id)
        if (turnResult.handled) {
          const turnLogger = createConversationLogger(userPhoneNumber, config.id, "awaiting_turn_selection")
          const turnCtx: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }

          if (turnResult.type === "invalid_selection") {
            // Número fuera de rango
            turnLogger.warn("Seleccion fuera de rango", { maxTurnos: turnResult.maxTurnos })
            const errMsg = buildInvalidSelectionMessage(turnResult.maxTurnos)
            await sendDirectResponse(turnCtx, errMsg, "awaiting_turn_selection")
            return
          }

          if (turnResult.type === "turn_selected") {
            // Turno seleccionado correctamente - mostrar detalle y opciones
            turnLogger.info("Turno seleccionado, enviando detalle y opciones de accion", {
              turno: turnResult.turno.fecha,
            })
            const selectedMsg = buildTurnSelectedMessage(turnResult.turno)
            await sendDirectResponse(turnCtx, selectedMsg, "awaiting_turn_selection")
            return
          }
        }
      }
    }

    // ============================================================================
    // INTERCEPTAR DESPEDIDAS (Sprint 3: Anti-Repetición)
    // SOLO si hay un recordatorio previo (contexto de turno), responder directamente
    // Si NO hay recordatorio previo, SIEMPRE pasar a OpenAI
    // ============================================================================
    if (message.type === "text") {
      const flags = await getEffectiveFeatureFlags(config.id)
      if (flags.antiRepetitionFarewell) {
        const farewellLogger = createConversationLogger(userPhoneNumber, config.id, "farewell-check")
        
        // Verificar si hay contexto de turno (indica que hubo un recordatorio previo)
        const chatbotDataForFarewell = await getAppointmentContext(userPhoneNumber, config.id)
        
        // SOLO procesar directamente si hay recordatorio previo
        if (chatbotDataForFarewell) {
          const patientName = chatbotDataForFarewell.paciente?.nombres || "amigo"
          
          const farewellResponse = await handleFarewellIfDetected(
            userMessage,
            userPhoneNumber,
            config.id,
            patientName
          )
          
          if (farewellResponse) {
            // Es una despedida - responder directamente sin OpenAI
            farewellLogger.info("Despedida interceptada (con recordatorio previo), respondiendo directamente", { 
              response: farewellResponse 
            })
            
            try {
              const farewellCtx: DirectResponseContext = {
                phoneNumberId: value.metadata.phone_number_id,
                accessToken: config.accessToken,
                userPhoneNumber,
                configId: config.id,
                clienteId: config.cliente_id,
              }
              await sendDirectResponse(farewellCtx, farewellResponse, "farewell")
              return
            } catch (error) {
              farewellLogger.error("Error enviando respuesta de despedida", error as Error)
              // Fallback: continuar a OpenAI
            }
          } else {
            farewellLogger.debug("No es una despedida, pasando a OpenAI")
          }
        } else {
          farewellLogger.debug("Sin recordatorio previo, pasando a OpenAI (no se procesa directamente)")
        }
      }
    }

    // ============================================================================
    // AI DISPATCHER (Sprint 60) — Capa híbrida de inteligencia
    // Solo activo cuando aiDispatcher flag está ON.
    // Si toma una decisión, ejecuta el handler correcto y retorna.
    // Si no (error / passthrough), cae al enqueueUserMessage normal.
    // NOTA (Refactor Paso 1, 18/8/2026): se saltea por completo si el dispatcher ya
    // se consultó más arriba (router primario / intercalada, ver dispatcherAlreadyAttempted)
    // para no volver a llamar a GPT-4o-mini con el mismo mensaje. Esto sólo afecta a
    // clientes con intentRouterFull ON; para el resto, este sigue siendo el único punto
    // de invocación, sin cambios.
    // ============================================================================
    if (message.type === "text" && !dispatcherAlreadyAttempted) {
      const dispatcherFlags = await getEffectiveFeatureFlags(config.id)
      if (dispatcherFlags.aiDispatcher) {
        try {
          const dispatcherLogger = createConversationLogger(userPhoneNumber, config.id, "ai-dispatcher")

          // Obtener contexto de turno e historial en paralelo (antes: secuencial)
          const [dispatcherAppCtx, dispatcherHistory] = await Promise.all([
            getAppointmentContext(userPhoneNumber, config.id).catch(() => null),
            import('./conversation-state/conversation-history')
              .then(m => m.getHistory(userPhoneNumber))
              .then(msgs => msgs.map((m: any) => `${m.role === 'user' ? 'Paciente' : 'Bot'}: ${m.content}`).join('\n'))
              .catch(() => ''),
          ])

          // Construir contexto completo del paciente
          // (buildDispatcherContext ya paraleliza sus propias lecturas Redis internamente)
          const dispatcherCtx = await buildDispatcherContext(
            userPhoneNumber,
            config.id,
            dispatcherAppCtx,
            dispatcherHistory,
            config.cliente_id
          )

          // Llamar al dispatcher (GPT-4o-mini con function calling)
          const dispatcherResult = await runAIDispatcher(
            userPhoneNumber,
            config.id,
            userMessage,
            dispatcherCtx
          )

          if (dispatcherResult.handled) {
            const executorDeps: ExecutorDeps = {
              phoneNumber: userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
              escalationPhone: telefonoParaMensajes(config),
            }

            const execResult = await executeDispatcherDecision(dispatcherResult, dispatcherCtx, executorDeps)
            dispatcherLogger.info('[Dispatcher] Acción ejecutada', { action: execResult.action.type, note: execResult.logNote })

            const dispatcherCtxDirect: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }

            const action = execResult.action

            if (action.type === 'send_and_return') {
              if (seCallaElCierre(action, config, userPhoneNumber, action.message)) return
              await sendDirectResponse(dispatcherCtxDirect, action.message, "ai-dispatcher")
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (action.type === 'end_conversation') {
              await clearActiveFlows(userPhoneNumber, config)
              if (seCallaElCierre(action, config, userPhoneNumber, action.message)) return
              await sendDirectResponse(dispatcherCtxDirect, action.message, "ai-dispatcher-end")
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (action.type === 'derive_to_human') {
              await handleDeriveToHuman(userPhoneNumber, userMessage, config, value, action.motivo)
              return
            }

            if (action.type === 'derive_external') {
              await offerHumanOrSendPhone(dispatcherCtxDirect, config, action.message, "ai-dispatcher-derive")
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (action.type === 'init_patient_detection') {
              const detResult = await initializePatientDetection(
                userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config)
              ,
            config.clientePortalWeb
          )
              // Bug (6/8/2026): el return era incondicional, así que cuando el
              // flag directPatientDetection está OFF (detResult.handled=false,
              // shouldCallOpenAI=true) el mensaje se marcaba como procesado sin
              // enviar ninguna respuesta ("hoal" sin contestar). Ahora solo se
              // corta acá si realmente se manejó; si no, cae al pipeline normal
              // de OpenAI más abajo.
              if (detResult?.handled) {
                if (detResult.message) {
                  await sendDirectResponse(dispatcherCtxDirect, detResult.message, "ai-dispatcher-menu")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
            }

            if (action.type === 'init_existing_patient_flow') {
              const patient = dispatcherCtx.patient
              // Preferencia de día/horario del primer mensaje (ver
              // shared/initial-preference.ts) — se aplica al listar turnos.
              await saveInitialTurnoPreference(userPhoneNumber, action.slots?.preferenciaHoraria)
              const initialMsg = action.slots?.profesional
                ? `Necesito turno con ${action.slots.profesional}`
                : action.slots?.especialidad
                  ? `Necesito turno de ${action.slots.especialidad}`
                  : undefined
              const existingResult = await initializeExistingPatientFlow(
                userPhoneNumber,
                '',  // patientId — se recupera durante el flujo desde la API
                patient.name ?? '',
                patient.dni ?? '',
                undefined,
                config.cliente_id,
                undefined,
                telefonoParaMensajes(config),
                initialMsg,
                'whatsapp',
                config.permitirNuevoTurno
              )
              if (existingResult?.handled && existingResult.message) {
                await sendExistingPatientResult(dispatcherCtxDirect, existingResult, "ai-dispatcher-existing")
              }
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (action.type === 'trigger_confirm_appointment') {
              if (dispatcherAppCtx) {
                const confirmMsg = buildConfirmationMessage(dispatcherAppCtx, 0)
                await sendDirectResponse(dispatcherCtxDirect, confirmMsg, "ai-dispatcher-confirm")
              } else {
                await sendDirectResponse(dispatcherCtxDirect, buildConfirmNotYetMessage(), "ai-dispatcher-confirm-not-yet")
              }
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (action.type === 'trigger_cancel_menu' || action.type === 'trigger_cancel_and_rebook') {
              // Doble confirmación de cancelación (setea awaiting_cancel_confirmation para
              // que el "1"/"2" se procese; antes usaba una firma incorrecta y no seteaba el
              // estado → mostraba "undefined" y se quedaba en bucle).
              const postAction = action.type === 'trigger_cancel_and_rebook' ? 'reschedule' : undefined
              if (await startCancelDoubleConfirm(userPhoneNumber, config, dispatcherCtxDirect, postAction)) return
              await sendDirectResponse(dispatcherCtxDirect, 'No encontré un turno activo para cancelar. Si necesitás ayuda, escribime.', "ai-dispatcher-cancel-no-turno")
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }

            if (action.type === 'init_familiar_flow') {
              // Reserva para un familiar → pedir DNI del familiar si hay detección activa.
              if (await requestFamiliarDni(userPhoneNumber, config, dispatcherCtxDirect)) return
              // Sin detección activa → menú normal (el paciente puede elegir "2").
              const detFam = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)
              if (detFam?.handled) {
                if (detFam.message) {
                  await sendDirectResponse(dispatcherCtxDirect, detFam.message, "ai-dispatcher-familiar")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
            }

            if (action.type === 'init_new_patient_flow') {
              // Preferencia de día/horario del primer mensaje (ver
              // shared/initial-preference.ts) — se aplica al listar turnos.
              await saveInitialTurnoPreference(userPhoneNumber, action.slots?.preferenciaHoraria)
              // Para pacientes nuevos sin DNI previo, iniciar flujo de detección.
              // Si el DNI ingresado no existe en el sistema, patient-detection
              // derivará automáticamente al flujo de paciente nuevo.
              const detResult = await initializePatientDetection(
                userPhoneNumber, config.id, config.cliente_id, config.displayName, userMessage, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config)
              ,
            config.clientePortalWeb
          )
              if (detResult?.handled) {
                if (detResult.message) {
                  await sendDirectResponse(dispatcherCtxDirect, detResult.message, "ai-dispatcher-new-patient")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
            }

            if (action.type === 'continue_active_flow') {
              // El mensaje es una respuesta válida al flujo activo.
              // Según el flujo activo, delegar al handler correspondiente.
              const flowType = dispatcherCtx.activeFlow.type
              if (flowType === 'existing_patient') {
                const existRes = await handleExistingPatientMessage(
                  userPhoneNumber, userMessage, config.cliente_id,
                  telefonoParaMensajes(config),
                  {
                    enableSearchByProfessional: config.enableSearchByProfessional !== false,
                    enableSearchBySpecialty: config.enableSearchBySpecialty !== false,
                    enableSearchByAnyDoctor: config.enableSearchByAnyDoctor !== false,
                    modoMedicoParticular: config.modoMedicoParticular,
                  }
                )
                if (existRes?.handled && existRes.message) {
                  await sendExistingPatientResult(dispatcherCtxDirect, existRes, "ai-dispatcher-continue-existing")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
              if (flowType === 'new_patient') {
                const newRes = await handleNewPatientMessage(
                  userPhoneNumber, userMessage, config.cliente_id, telefonoParaMensajes(config)
                )
                if (newRes?.handled && newRes.message) {
                  await sendExistingPatientResult(dispatcherCtxDirect, newRes, "ai-dispatcher-continue-new")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
              if (flowType === 'patient_detection') {
                const detRes = await handlePatientDetectionMessage(
                  userPhoneNumber, userMessage, config.id, config.cliente_id,
                  config.displayName, telefonoParaMensajes(config)
                )
                if (detRes?.handled && detRes.message) {
                  await sendDirectResponse(dispatcherCtxDirect, detRes.message, "ai-dispatcher-continue-detection")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
              // 7/9/2026 — Estos dos tipos son nuevos en el contexto (auditoría de
              // visibilidad de flujos). Sus mensajes los atienden handlers que
              // corren ANTES en la cascada (handlePendingFlowResponse para las
              // decisiones pendientes, handleDNIIfAwaiting para la espera de DNI),
              // así que acá lo correcto es NO responder nada y dejar que el
              // pipeline siga su curso: si intentáramos "continuar el flujo"
              // desde acá lo duplicaríamos.
              //
              // Lo importante es que NO caigan al bloque de más abajo, que muestra
              // el menú principal y borraría la pregunta pendiente.
              const cedeALaCascada = flowType === 'decision_pendiente' || flowType === 'esperando_dni'
              if (cedeALaCascada) {
                createConversationLogger(userPhoneNumber, config.id, "ai-dispatcher")
                  .info('[Dispatcher] continuar_flujo con decisión/DNI pendiente — cede a la cascada', { flowType })
              }

              if (!cedeALaCascada && flowType === 'reschedule') {
                // 31/8/2026: el reagendamiento ahora figura como flujo activo en el
                // contexto del dispatcher. Sin esta rama, un 'continue_active_flow'
                // durante un reagendamiento caía al bloque de abajo y mostraba el
                // menú principal — el mismo reinicio de conversación que sufrió Ives.
                const reschedRes = await processRescheduleMessage(
                  userMessage, value.metadata.phone_number_id, config.accessToken,
                  userPhoneNumber, config.id, config.cliente_id,
                )
                if (reschedRes?.handled) {
                  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                  return
                }
              }
              // Sin flujo activo reconocido: mostrar menú principal. Si
              // directPatientDetection está OFF, initializePatientDetection
              // devuelve handled:false + shouldCallOpenAI:true — antes acá se
              // ignoraba esa señal y se cortaba sin responder nada (mismo bug
              // que "hoal" sin contestar, 6/8/2026). Ahora cae a OpenAI.
              if (!cedeALaCascada) {
                const noFlowResult = await initializePatientDetection(
                  userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config)
                ,
            config.clientePortalWeb
          )
                if (noFlowResult?.handled) {
                  if (noFlowResult.message) {
                    await sendDirectResponse(dispatcherCtxDirect, noFlowResult.message, "ai-dispatcher-no-flow-menu")
                  }
                  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                  return
                }
              }
            }

            // action.type === 'passthrough' → con dispatcher activo, mostrar menú principal
            // en lugar de caer a OpenAI (que puede inventar información incorrecta).
            // Igual que arriba: si el menú determinístico está deshabilitado por
            // flag, es preferible ceder a OpenAI antes que no responder nada.
            if (action.type === 'passthrough') {
              createConversationLogger(userPhoneNumber, config.id, "ai-dispatcher")
                .info('[Dispatcher] Passthrough — mostrando menú principal')
              const passthroughResult = await initializePatientDetection(
                userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config)
              ,
            config.clientePortalWeb
          )
              if (passthroughResult?.handled) {
                if (passthroughResult.message) {
                  await sendDirectResponse(dispatcherCtxDirect, passthroughResult.message, "ai-dispatcher-passthrough-menu")
                }
                await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                return
              }
            }
          }
        } catch (dispatcherError) {
          createConversationLogger(userPhoneNumber, config.id, "ai-dispatcher")
            .error('[Dispatcher] Error crítico — mostrando menú principal como fallback', dispatcherError as Error)
          // Con dispatcher activo, ante error mostramos el menú en lugar de caer a OpenAI
          try {
            const errorCtxDirect: DirectResponseContext = {
              phoneNumberId: value.metadata.phone_number_id,
              accessToken: config.accessToken,
              userPhoneNumber,
              configId: config.id,
              clienteId: config.cliente_id,
            }
            const errorResult = await initializePatientDetection(
              userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config)
            ,
            config.clientePortalWeb
          )
            if (errorResult?.handled) {
              if (errorResult.message) {
                await sendDirectResponse(errorCtxDirect, errorResult.message, "ai-dispatcher-error-menu")
              }
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
            // Igual que el resto: si el flag está OFF (handled:false), no cortar
            // en silencio — caer al enqueue normal (OpenAI) como último recurso.
          } catch {
            // Si incluso el fallback falla, caer al enqueue como último recurso
          }
        }
      }
    }

    // ============================================================================
    // RETIRO CONTROLADO DEL FALLBACK LIBRE (bajo intentRouterFull)
    // En vez de enviar mensajes de texto no resueltos al asistente libre de OpenAI
    // (que puede inventar información), damos una respuesta determinística:
    //  - En medio de un flujo → re-mostramos el paso actual (sin inventar).
    //  - Sin flujo activo → menú principal.
    // (Audio y reagendamiento siguen por el camino normal — necesitan OpenAI.)
    // ============================================================================
    if (message.type === "text" && config.cliente_id) {
      const routerFullFallback = (await getEffectiveFeatureFlags(config.id)).intentRouterFull === true
      if (routerFullFallback) {
        // Refactor Paso 2: cálculo centralizado (antes: Promise.all propio acá,
        // más una llamada aparte a isRescheduleFlowActive un poco más abajo — ver
        // lib/conversation-state/active-flow.ts).
        const activeFlowFallback = await resolveActiveFlow(userPhoneNumber, config.id)
        const detA = activeFlowFallback.detection
        const exA = activeFlowFallback.existing
        const npA = activeFlowFallback.newPatient
        const bkA = activeFlowFallback.booking
        // NOTA: detA (patient_detection) queda afuera de "inRealFlow" a propósito.
        // Ese flujo es determinístico y tiene su propio mecanismo de resume
        // (initializePatientDetection → menú actual reconstruido desde el estado
        // en Redis, respetando la ventana de recordatorio). Incluirlo acá hacía
        // que se reutilizara el hist-scrape de más abajo (pensado para los flujos
        // legacy de reserva paso a paso vía OpenAI), lo que podía resucitar un
        // mensaje viejo del historial de conversación como si fuera el paso
        // actual — ej. un menú "¿qué tipo de turno necesitas?" de una intención
        // de reserva anterior, mostrado fuera de contexto. Caso Liliana, tel.
        // 1155891028, 9/7/2026: ver PLAN-DE-TRABAJO.md.
        const inRealFlow = exA || npA || !!bkA
        const reschedActive = activeFlowFallback.reschedule
        // Si hay reagendamiento activo, dejamos que siga por el enqueue (camino legacy).
        if (!reschedActive) {
          const ctxFallback: DirectResponseContext = {
            phoneNumberId: value.metadata.phone_number_id,
            accessToken: config.accessToken,
            userPhoneNumber,
            configId: config.id,
            clienteId: config.cliente_id,
          }
          if (detA) {
            // Flujo de detección de paciente activo: resumir con el menú corto
            // "¿En qué más puedo ayudarte?" (returnPatientToMenu), NO con el saludo
            // completo de initializePatientDetection ("bienvenido de nuevo... soy
            // Iris...") — ese saludo es para el primer contacto, repetirlo acá
            // duplicaba la bienvenida y el listado de turnos al final de cada
            // respuesta. Fallback a initializePatientDetection solo si el estado
            // ya expiró. Caso Juan, tel. 1167225248, 9/7/2026: ver PLAN-DE-TRABAJO.md.
            let menuMsg: string | null = await returnPatientToMenu(userPhoneNumber)
            let menuButtons: Array<{ id: string; title: string }> | undefined
            if (!menuMsg) {
              const det = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)
              menuMsg = det?.handled && det.message ? det.message : null
              menuButtons = (det as any)?.buttons
            }
            if (menuMsg) {
              await sendDirectResponse(ctxFallback, menuMsg, "router-fallback-patient-detection-resume", menuButtons)
            }
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          } else if (inRealFlow) {
            // Refactor Paso 3 (18/8/2026): antes se buscaba el marcador "Para continuar
            // con tu turno:" en el último mensaje del historial (nunca coincidía, ver
            // nota en runInterjectionInActiveFlow más arriba). Ahora se lee el prompt
            // del paso guardado explícitamente al enviarlo, exacto y sin scraping.
            const TRANSITION = 'Para continuar con tu turno:'
            const step = await getStepPrompt(userPhoneNumber, config.id)
            const btns = await getStepButtons(userPhoneNumber, config.id)
            const fbMsg = step && step.trim()
              ? `Perdón, no te entendí. ${TRANSITION}\n\n${step.trim()}`
              : 'Perdón, no te entendí. ¿Podés repetirlo?'
            await sendDirectResponse(ctxFallback, fbMsg, "router-fallback-resume", btns || undefined)
            return
          } else {
            const det = await initializePatientDetection(userPhoneNumber, config.id, config.cliente_id, config.displayName, undefined, undefined, undefined, config.permitirNuevoTurno, config.permitirCancelacion, telefonoParaMensajes(config), config.clientePortalWeb)
            if (det?.handled && det.message) {
              await sendDirectResponse(ctxFallback, det.message, "router-fallback-menu", (det as any).buttons)
            }
            await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
            return
          }
        }
      }
    }

    // Encolar el mensaje para procesamiento secuencial por usuario
    await enqueueUserMessage(userPhoneNumber, {
      userMessage,
      messageType: message.type,
      phoneNumberId: value.metadata.phone_number_id,
      config,
      audioId,
      audioMimeType,
    })

  } catch (error) {
    console.error("[WHATSAPP] Error al procesar el mensaje:", (error as Error).message)
  }
}

// Función para procesar un mensaje individual (llamada desde la cola)
export async function processIndividualMessage(
  userMessage: string,
  phoneNumberId: string,
  config: any,
  userPhoneNumber: string,
  messageType = "text",
  audioId?: string,
  audioMimeType?: string,
  routeToReagendamiento?: boolean,
  functionArgs?: any,
) {

  try {
    // ============================================================================
    // MANEJO ESPECIAL PARA REAGENDAMIENTO (FLUJO DETERMINISTICO)
    // ============================================================================
    if (routeToReagendamiento && functionArgs) {

      // Restricción por configuración del cliente (WhatsAppConfig.permitirReagendamiento,
      // default true). Corta antes de buscar turnos disponibles.
      if (config.permitirReagendamiento === false) {
        await sendDirectResponse(
          { phoneNumberId, accessToken: config.accessToken, userPhoneNumber, configId: config.id, clienteId: config.cliente_id },
          `Actualmente no es posible reagendar turnos por este medio.\n\n` +
            fraseDerivacion('Para reagendar tu turno, por favor contactanos', telefonoParaMensajes(config)),
          "reagendamiento-no-permitido",
        )
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return
      }

      // Verificar feature flag para usar flujo determinístico
      const rescheduleFlags = await getFeatureFlagsForReschedule(config.id)
      
      if (rescheduleFlags.directReagendamiento) {
        
        try {
          // Obtener turnos disponibles del mismo profesional y sede
          const { buscarTurnosDisponibles } = await import("./api-tools/api-functions")
          
          // Extraer datos del turno cancelado
          const turnoData = functionArgs.turno_cancelado
          const pacienteData = functionArgs.paciente
          
          
          // Verificar que tenemos los IDs necesarios
          if (!turnoData.profesional_id || !turnoData.sede_id) {
            console.error(`[WHATSAPP] Faltan IDs para buscar turnos:`, {
              profesional_id: turnoData.profesional_id,
              sede_id: turnoData.sede_id,
            })
            // Fallback al flujo legacy de OpenAI
          } else {
            const today = new Date()
            const formatDate = (date: Date) => date.toISOString().split("T")[0]
            const primerNombre = pacienteData.nombres.split(" ")[0]

            // Helper: buscar turnos con el mismo profesional y sede
            const buscarConRango = async (dias: number) => {
              const hasta = new Date(today)
              hasta.setDate(today.getDate() + dias)
              const rango = `${formatDate(today)} a ${formatDate(hasta)}`
              // 26/8/2026 (caso Andrea/Carmen): antes se mandaba pacienteData.dni acá
              // pensando que filtraba por obra social. La request real de get_turnos
              // NO lleva Paciente_DNI — mandarlo hacía que el proxy devolviera 0 turnos
              // aunque el profesional SÍ tuviera agenda libre en esa sede (incluso el
              // horario recién liberado por la propia cancelación). La elegibilidad por
              // obra social se resuelve aparte (existing-patient-flow, get_obras_sociales)
              // y cada turno ya viene con su propio flag admite_reagendamiento.
              const resp = await buscarTurnosDisponibles(
                rango,
                undefined,
                undefined,
                turnoData.profesional_id,
                config.cliente_id,
                turnoData.sede_id,
              )
              if (!resp.exito) return []

              // El proxy puede devolver los turnos agrupados por fecha
              // ([{ fecha, turnos: [...] }]) o como lista directa. Aplanamos y
              // normalizamos al formato TurnoDisponible (campos en minúscula) que
              // espera el flujo de reagendamiento; de lo contrario formatTime(hora)
              // recibe undefined y lanza "Cannot read properties of undefined (reading 'length')".
              const raw: any[] = resp.datos?.turnos_disponibles || resp.datos || []
              const planos: any[] = []
              for (const item of raw) {
                if (item && Array.isArray(item.turnos)) {
                  planos.push(...item.turnos)
                } else if (item) {
                  planos.push(item)
                }
              }

              const formatFechaAr = (fechaStr: string): string => {
                if (!fechaStr) return ""
                const [y, m, d] = fechaStr.split("-")
                return y && m && d ? `${d}/${m}/${y}` : fechaStr
              }

              return planos
                // Solo ofrecer turnos que el propio sistema marca como reagendables online
                // (admite_reagendamiento). Si el campo no viene en la respuesta, no filtramos
                // por él (compatibilidad con proxies que no lo envían).
                .filter((t: any) => t.admite_reagendamiento !== false)
                .map((t: any) => {
                  const fecha = t.Fecha || t.fecha || ""
                  const horaRaw = (t.Hora || t.hora || t.hora_formateada || "").toString()
                  const horaCorta = horaRaw.trim().substring(0, 5)
                  return {
                    id: t.Id || t.id || t.Agenda_Id || t.agenda_id || "",
                    fecha,
                    fecha_formateada: t.fecha_formateada || formatFechaAr(fecha),
                    hora: horaRaw,
                    hora_formateada: t.hora_formateada || horaCorta,
                    profesional:
                      t.Profesional_Nombre || t.profesional || t.profesional_nombre || turnoData.profesional || "",
                    profesional_id: t.Profesional_Id || t.profesional_id || turnoData.profesional_id || "",
                    sede: t.Sede_Nombre || t.sede || t.sede_nombre || turnoData.sede || "",
                    direccion: t.Direccion || t.direccion || "",
                    agenda_id: t.Id || t.id || t.Agenda_Id || t.agenda_id || "",
                    disponibilidad: 1,
                  }
                })
            }

            // Buscar en los próximos 60 días (mismo profesional y sede), igual que la reserva
            // normal. Antes usaba búsqueda progresiva (14→30→60) y se detenía en el primer rango
            // con turnos, por eso la lista salía más corta.
            {
              const turnos = await buscarConRango(60)
              if (Array.isArray(turnos) && turnos.length > 0) {
                // Pasar chatbotData completo (con turno_cancelado) para que startRescheduleFlow
                // tenga el contexto correcto al construir el estado del flujo
                const chatbotDataParaReschedule = await getAppointmentContext(userPhoneNumber, config.id)
                const result = await startRescheduleFlow(
                  chatbotDataParaReschedule || ({ paciente: pacienteData, turnos: [] } as any),
                  turnos,
                  phoneNumberId,
                  config.accessToken,
                  userPhoneNumber,
                  config.id,
                  config.cliente_id
                )
                if (result.handled) {
                  await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
                  return
                }
              }
            }

            // Sin turnos con el mismo profesional/sede en 60 días → recién ACÁ (como fallback,
            // después de haber buscado mismo profesional y misma sede) se ofrece la búsqueda
            // ampliada. Ofrecerla es correcto en este punto, no al inicio.
            const { buildNoTurnosConProfesionalMessage, buildNoTurnosSaveSearchTypeState } =
              await import("./conversation-state/reschedule-templates")
            const noTurnosMsg = buildNoTurnosConProfesionalMessage(
              primerNombre,
              turnoData.profesional
            )
            await sendDirectResponse(
              { phoneNumberId, accessToken: config.accessToken, userPhoneNumber, configId: config.id, clienteId: config.cliente_id },
              noTurnosMsg,
              "reagendamiento-no-turnos"
            )

            // Guardar estado awaiting_search_type con datos del paciente y turno cancelado
            await buildNoTurnosSaveSearchTypeState(
              userPhoneNumber,
              config.id,
              turnoData,
              pacienteData
            )
            return
          }
          
        } catch (error) {
          console.error(`[WHATSAPP] Error en flujo determinístico de reagendamiento:`, (error as Error).message)
          // Fallback al flujo de OpenAI si hay error
        }
      }
      
      // ========================================================================
      // FLUJO LEGACY (OpenAI) - Se usa si flag OFF o como fallback
      // ========================================================================

      try {
        // MIGRADO (27/8/2026): antes este bloque creaba un thread nuevo y lo
        // "switcheaba" a un Assistant especializado en reagendamiento
        // (config.whatsappReagendamientoAssistantId), vía la Assistants API
        // (beta.threads), dada de baja por OpenAI el 26/8/2026 sin período de
        // gracia. Ya no existe ese mecanismo de switch: ese Assistant
        // específico no tenía sus instructions respaldadas antes del sunset
        // (solo se pudo rescatar el Assistant principal, "New_Treelan_Responses",
        // en docs/assistant-backups/assistant-config-2026-07-13.json — ver
        // PLAN-DE-TRABAJO.md), así que este camino ahora usa el mismo motor y las
        // mismas instrucciones que el resto del flujo (lib/openai-responses.ts),
        // con el detalle del turno cancelado incluido en el mensaje de arranque.
        const { formatScheduleForSystemBlock: formatSchedule } = await import("./utils/schedule-formatter")
        const { getArgentinaDateTime: getArgentinaDT } = await import("./utils/date-utils")
        const { getResponsesReply } = await import("./openai-responses")
        const fechaHora = getArgentinaDT()
        const scheduleInfo = formatSchedule(config)

        const systemBlock = `[SISTEMA]
Nombre: ${config.displayName}
FechaHora: ${fechaHora}
PrimerMensaje: true
TipoMensaje: assistant_switch
PacienteCelular: ${userPhoneNumber}${telefonoParaMensajes(config) ? `\nNumeroDerivacion: ${contactoDerivacionEnLinea(telefonoParaMensajes(config))}` : ""}
FuncionOrigen: route_to_reagendamiento${scheduleInfo}
[/SISTEMA]

${JSON.stringify(functionArgs, null, 2)}

Hola, quisiera reagendar mi turno.`

        // Trackear inicio de reagendamiento
        if (config.cliente_id) {
          const { trackRescheduleStarted } = await import("./appointment-stats")
          await trackRescheduleStarted(config.cliente_id, userPhoneNumber)
        }

        await getResponsesReply({
          phoneNumberId,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id || "",
          accessToken: config.accessToken,
          messageToSend: systemBlock,
        })

        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return
      } catch (error) {
        console.error(`[WHATSAPP] Error en reagendamiento:`, (error as Error).message)
        await sendWhatsAppMessage(
          phoneNumberId,
          config.accessToken,
          userPhoneNumber,
          "Lo siento, hubo un error al iniciar el proceso de reagendamiento. Por favor, intenta nuevamente."
        )
        await updateWhatsAppStats(config.id, { errors: 1 })
        return
      }
    }

    // ============================================================================
    // INTERCEPTOR: FLUJO DE REAGENDAMIENTO ACTIVO
    // ============================================================================
    // Si el usuario está en medio de un flujo de reagendamiento determinístico,
    // procesar el mensaje con el handler determinístico
    const rescheduleActive = await isRescheduleFlowActive(userPhoneNumber, config.id)
    if (rescheduleActive) {
      // BUGFIX (11/7/2026, casos Belen/1154668024 y Carlos/1169780949): todo este
      // interceptor corría sin try/catch propio — cualquier excepción en
      // processRescheduleMessage o en la resolución de "búsqueda ampliada" caía en
      // el catch genérico de processIndividualMessage, que además solo logueaba
      // error.message (sin stack). El caso de Carlos probó que el problema no es
      // exclusivo de un searchType puntual (le pasó con "1", a Belen con "3") —
      // ambos casos comparten este mismo interceptor, así que se envuelve el
      // bloque COMPLETO, no solo la llamada a resumeExistingPatientBroadSearch.
      try {
        const rescheduleResult = await processRescheduleMessage(
          userMessage,
          phoneNumberId,
          config.accessToken,
          userPhoneNumber,
          config.id,
          config.cliente_id
        )

        if (rescheduleResult.handled) {
          // Guardar el mensaje del usuario antes de salir
          await saveConversationMessage({
            id: nanoid(),
            role: "user",
            content: userMessage,
            timestamp: new Date().toISOString(),
            phoneNumber: userPhoneNumber,
            configId: config.id,
          })
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }

        // Si necesita fallback a OpenAI para NLU, continuar con flujo normal
        if (rescheduleResult.fallbackToOpenAI && rescheduleResult.fallbackContext) {
          const fc: any = rescheduleResult.fallbackContext
          // Búsqueda ampliada post-60-días (el paciente ya eligió 1/2/3: médico
          // particular / especialidad / cualquier médico) y YA estaba identificado
          // (DNI, obra social y sede vienen del turno recién cancelado). Antes acá
          // se descartaba ese contexto y el mensaje caía al pipeline genérico de
          // OpenAI sin ningún dato del paciente, tratándolo como paciente nuevo
          // (volvía a pedir DNI/apellido/nombre/obra social desde cero). Caso
          // Margarita, tel. 1140281277, 9/7/2026: ver PLAN-DE-TRABAJO.md.
          if (fc.type === 'reschedule_broad_search' && fc.paciente) {
            const resumeResult = await resumeExistingPatientBroadSearch(
              userPhoneNumber,
              config.cliente_id,
              {
                patientDNI: fc.pacienteDni || fc.paciente.dni || '',
                patientFirstName: fc.paciente.nombres,
                patientLastName: fc.paciente.apellido,
                obraSocialId: fc.obraSocialId,
                sedeId: fc.sedeId,
                searchType: fc.searchType,
              },
              telefonoParaMensajes(config),
              {
                enableSearchByProfessional: config.enableSearchByProfessional !== false,
                enableSearchBySpecialty: config.enableSearchBySpecialty !== false,
                enableSearchByAnyDoctor: config.enableSearchByAnyDoctor !== false,
                modoMedicoParticular: config.modoMedicoParticular,
              }
            )
            if (!resumeResult.shouldCallOpenAI) {
              const ctxResume: DirectResponseContext = {
                // `value` es de handleMessage y acá no existe: esta función
                // recibe el `phoneNumberId` por parámetro (18/11/2026). Tal
                // como estaba, el paciente que retomaba un reagendamiento se
                // encontraba con un corte, no con una respuesta.
                phoneNumberId,
                accessToken: config.accessToken,
                userPhoneNumber,
                configId: config.id,
                clienteId: config.cliente_id,
              }
              if (resumeResult?.handled && resumeResult.message) {
                await sendExistingPatientResult(ctxResume, resumeResult, "reschedule-broad-search-existing")
              }
              await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
              return
            }
            // shouldCallOpenAI (ej: feature flag directPacienteExistente apagado) → cede al pipeline normal
          }
          // Otros tipos de fallback (NLU ambigua dentro del flujo) → el flujo normal (asst_router) se encarga
        }
      } catch (rescheduleError) {
        // OJO: acá NO hay un `logger` (createConversationLogger) en scope —
        // processIndividualMessage usa console.error directo en todo el resto
        // de la función; loguear el error completo (no sólo .message) es lo
        // que faltaba para poder diagnosticar estos casos la próxima vez.
        console.error(
          `[WHATSAPP] Error en interceptor de reagendamiento activo (mensaje="${userMessage.substring(0, 60)}") para ${userPhoneNumber}:`,
          rescheduleError,
        )

        // Limpiar TANTO el estado de reagendamiento (por si quedó a mitad de
        // camino) como el de paciente existente (por si ya se había armado),
        // para que un reintento no vuelva a chocar con un estado roto.
        await clearExistingPatientFlow(userPhoneNumber).catch(() => {})
        try {
          const { clearRescheduleState } = await import("./conversation-state/reschedule-flow-handler")
          await clearRescheduleState(userPhoneNumber, config.id)
        } catch (clearError) {
          console.error("[WHATSAPP] Error limpiando estado de reagendamiento tras excepción:", clearError)
        }

        const ctxRescheduleError: DirectResponseContext = {
          // Ídem: `value` no existe en esta función. Y acá dolía más, porque
          // es el camino que avisa que el reagendamiento falló: el aviso
          // moría con un ReferenceError encima del error que venía a contar.
          phoneNumberId,
          accessToken: config.accessToken,
          userPhoneNumber,
          configId: config.id,
          clienteId: config.cliente_id,
        }
        // Mensaje genérico a propósito: este catch envuelve TODO el interceptor
        // de reagendamiento (todas sus fases), no sólo el tramo posterior a una
        // cancelación — no podemos asumir que el turno ya fue cancelado acá.
        await sendDirectResponse(
          ctxRescheduleError,
          `Tuvimos un problema procesando tu pedido de reagendar el turno. Por favor escribime "turno" para intentar de nuevo.\n\n` +
            fraseDerivacion('También podés comunicarte directamente con la clínica', telefonoParaMensajes(config)),
          "reschedule-flow-error",
        )
        await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
        return
      }
    }

    // ============================================================================
    // PROCESAMIENTO NORMAL DE MENSAJES
    // ============================================================================
    // 14/9/2026: en la práctica este bloque ya no se alcanza desde WhatsApp.
    // handleMessage transcribe ANTES de rutear y encola el mensaje como "text",
    // justamente para que el audio recorra el mismo camino que un mensaje
    // tipeado (ver "AUDIO → TEXTO, ANTES DE RUTEAR"). Se conserva como red de
    // seguridad para cualquier otro llamador de la cola que todavía encole un
    // audio sin transcribir; si se elimina, ese caso quedaría sin transcripción.
    if (messageType === "audio" && audioId) {

      try {
        // 31/8/2026: se descarga UNA vez y se usa para dos cosas — transcribir y
        // guardar el original, para poder escuchar en el panel qué dijo realmente
        // el paciente cuando la transcripción no cierra. Antes se descargaba
        // dentro de transcribeWhatsAppAudio y el audio se perdía.
        const audioBuffer = await downloadWhatsAppMedia(audioId, config.accessToken)

        // No se espera: guardar el audio nunca debe demorar la respuesta al paciente.
        void saveConversationAudio(config.id, userPhoneNumber, audioId, audioBuffer, audioMimeType).catch(() => {})

        const transcription = await transcribeAudio(audioBuffer, audioMimeType)

        if (transcription && transcription.trim()) {
          // Use the transcription as the user message
          userMessage = transcription

          // El mensaje del paciente se guarda ACÁ y no en handleMessage: allá el
          // audio todavía no estaba transcripto, así que el panel guardaba una
          // burbuja vacía por cada nota de voz (bug detectado el 31/8/2026 al
          // implementar la reproducción). Con audioMessageId el panel además
          // ofrece el reproductor del audio original.
          await saveConversationMessage({
            id: nanoid(),
            role: "user",
            content: transcription,
            timestamp: new Date().toISOString(),
            phoneNumber: userPhoneNumber,
            configId: config.id,
            messageType: "audio",
            audioMessageId: audioId,
          })
          // Historial conversacional (lo usa el dispatcher): también se hace acá
          // por el mismo motivo, con el texto ya transcripto.
          appendToHistory(userPhoneNumber, { role: 'user', text: transcription, timestamp: Date.now() }).catch(() => {})
          // Continue processing as a normal text message
        } else {
          const errorMessage =
            "Lo siento, no pude entender el audio que enviaste. ¿Podrías intentar nuevamente o enviar tu mensaje por escrito?"

            await saveConversationMessage({
              id: nanoid(),
              role: "assistant",
              content: errorMessage,
              timestamp: new Date().toISOString(),
              phoneNumber: userPhoneNumber,
              configId: config.id,
              messageType: "error",
            })

          await sendWhatsAppMessage(phoneNumberId, config.accessToken, userPhoneNumber, errorMessage)
          await updateWhatsAppStats(config.id, { messagesProcessed: 1 })
          return
        }
      } catch (transcriptionError) {
        console.error(`[WHATSAPP] ❌ Error transcribiendo audio:`, transcriptionError)

        const errorMessage =
          "Lo siento, hubo un problema al procesar tu mensaje de voz. ¿Podrías intentar nuevamente o enviar tu mensaje por escrito?"

        await saveConversationMessage({
          id: nanoid(),
          role: "assistant",
          content: errorMessage,
          timestamp: new Date().toISOString(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
          messageType: "error",
        })

        await sendWhatsAppMessage(phoneNumberId, config.accessToken, userPhoneNumber, errorMessage)
        await updateWhatsAppStats(config.id, { errors: 1 })
        return
      }
    }

    if (messageType === "sticker" || messageType === "reaction") {
      // Update stats - message received but not processed
      await updateWhatsAppStats(config.id, { messagesReceived: 1 })
      return // Exit early, don't process or respond
    }

    // Obtener o crear un thread para este usuario
    let threadResult
    try {
      threadResult = await getThreadForUser(userPhoneNumber, config.id)
      if (threadResult.assistantId) {
      }
    } catch (error) {
      console.error("[WHATSAPP] Error al obtener thread ID:", (error as Error).message)

      const errorMessage =
        "Lo siento, ha ocurrido un error al procesar tu mensaje. Por favor, intenta de nuevo más tarde."

      try {
        await saveConversationMessage({
          id: nanoid(),
          role: "assistant",
          content: errorMessage,
          timestamp: new Date().toISOString(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
          messageType: "error",
        })
      } catch (saveError) {
        console.error(`[WHATSAPP] ❌ Error guardando mensaje de error:`, saveError)
      }

      await sendWhatsAppMessage(phoneNumberId, config.accessToken, userPhoneNumber, errorMessage)
      // Actualizar estadísticas - error
      await updateWhatsAppStats(config.id, { errors: 1 })
      return
    }

    const scheduleInfo = formatScheduleForSystemBlock(config)

    let messageToSend = `[SISTEMA]
Nombre: ${config.displayName}
FechaHora: ${getArgentinaDateTime()}
PrimerMensaje: ${threadResult.isNewThread}
TipoMensaje: ${messageType}
PacienteCelular: ${userPhoneNumber}${telefonoParaMensajes(config) ? `\nNumeroDerivacion: ${contactoDerivacionEnLinea(telefonoParaMensajes(config))}` : ""}${scheduleInfo}
[/SISTEMA]

${userMessage}`

    // Si es un thread reseteado, indicarlo
    if (threadResult.isResetThread) {
      messageToSend = `[SISTEMA]
Nombre: ${config.displayName}
FechaHora: ${getArgentinaDateTime()}
PrimerMensaje: true
ThreadReseteado: true
TipoMensaje: ${messageType}
PacienteCelular: ${userPhoneNumber}${telefonoParaMensajes(config) ? `\nNumeroDerivacion: ${contactoDerivacionEnLinea(telefonoParaMensajes(config))}` : ""}${scheduleInfo}
[/SISTEMA]

${userMessage}`
    }


    // Obtener respuesta del asistente
    // MIGRADO (27/8/2026): antes usaba getAssistantResponse (Assistants API,
    // beta.threads/beta.runs, dada de baja por OpenAI el 26/8/2026 sin período
    // de gracia) con un mecanismo de recovery que creaba un thread nuevo si
    // OpenAI devolvía 404 — ese recovery también llamaba a beta.threads.create()
    // y por lo tanto estaba igual de roto. Se reemplaza por lib/openai-responses.ts
    // (Responses API + historial propio en Redis), que maneja sus propios
    // reintentos y su propio mensaje de error al paciente si algo falla, así
    // que no hace falta duplicar esa lógica acá.
    try {
      const { getResponsesReply } = await import("./openai-responses")
      const result = await getResponsesReply({
        phoneNumberId,
        userPhoneNumber,
        configId: config.id,
        clienteId: config.cliente_id || "",
        accessToken: config.accessToken,
        messageToSend,
      })

      await updateWhatsAppStats(config.id, result.success ? { messagesProcessed: 1 } : { errors: 1 })
    } catch (error) {
      // getResponsesReply ya intenta enviar su propio mensaje de error al
      // paciente antes de propagar — este catch es sólo para no perder el
      // conteo de stats si ni siquiera eso se pudo completar.
      console.error("[WHATSAPP] Error al obtener respuesta del asistente:", (error as Error).message)
      await updateWhatsAppStats(config.id, { errors: 1 })
    }

  } catch (error) {
    // BUGFIX (11/7/2026): antes se logueaba sólo (error as Error).message —
    // se perdía el stack trace, con lo cual cualquier excepción que llegara
    // hasta este catch (el más externo de toda la función) quedaba prácticamente
    // indiagnosticable después del hecho. Se loguea el objeto completo.
    console.error(`[WHATSAPP] Error al procesar mensaje individual para usuario ${userPhoneNumber}:`, error)

    const errorMessage =
      "Lo siento, ha ocurrido un error al procesar tu mensaje. Por favor, intenta de nuevo más tarde."

    try {
        await saveConversationMessage({
          id: nanoid(),
          role: "assistant",
          content: errorMessage,
          timestamp: new Date().toISOString(),
          phoneNumber: userPhoneNumber,
          configId: config.id,
          messageType: "error",
        })
    } catch (saveError) {
      console.error(`[WHATSAPP] ❌ Error guardando mensaje de error:`, saveError)
    }

    // Enviar mensaje de error al usuario
    try {
      await sendWhatsAppMessage(phoneNumberId, config.accessToken, userPhoneNumber, errorMessage)
    } catch (sendError) {
      console.error("[WHATSAPP] Error al enviar mensaje de error:", sendError)
    }
  }
}
