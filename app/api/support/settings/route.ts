import { NextResponse } from "next/server"
import { getSessionFromRequest } from "@/lib/auth"
import { getWhatsAppConfigsByTenant } from "@/lib/db"
import { getClientFeatureFlags, setClientFeatureFlags } from "@/lib/conversation-state/feature-flags"
import { closeAllActiveSessionsForConfig } from "@/lib/human-support"
import {
  getHumanSupportSchedule,
  setHumanSupportSchedule,
} from "@/lib/human-support-schedule"
import {
  getExcepcionesDeAtencion,
  setExcepcionesDeAtencion,
} from "@/lib/human-support-excepciones"
import type { DaySchedule } from "@/lib/types"

export const dynamic = "force-dynamic"

// Only these two flags can be toggled by clinic agents
const ALLOWED_FLAGS = ["humanSupport", "humanSupportOfferToPatient"] as const
type AllowedFlag = (typeof ALLOWED_FLAGS)[number]

// ── GET: all human-support settings for this tenant's configs ─────────────────
export async function GET(request: Request) {
  try {
    const session = await getSessionFromRequest(request)
    if (!session) {
      return NextResponse.json({ success: false, error: "No autenticado" }, { status: 401 })
    }

    const configs = await getWhatsAppConfigsByTenant(session.tenantId)
    if (!configs.length) {
      return NextResponse.json({ success: true, settings: [] })
    }

    const settings = await Promise.all(
      configs.map(async (config) => {
        const flags = await getClientFeatureFlags(config.id)
        const schedule = await getHumanSupportSchedule(config.id)
        // Los días sin atención viajan junto al horario: son la misma pregunta
        // —"¿cuándo hay alguien?"— y pedirlos aparte obligaría a la pantalla a
        // hacer dos viajes para dibujar una sola sección.
        const excepciones = await getExcepcionesDeAtencion(config.id)
        return {
          configId: config.id,
          configName: config.displayName || config.alias || config.id,
          timezone: config.timezone || "America/Argentina/Buenos_Aires",
          humanSupport: flags.humanSupport ?? false,
          humanSupportOfferToPatient: flags.humanSupportOfferToPatient ?? false,
          humanSupportSchedule: schedule,
          excepciones,
        }
      })
    )

    return NextResponse.json({ success: true, settings })
  } catch (error: any) {
    console.error("[API Support Settings GET] Error:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

// ── POST: update a flag or the schedule ───────────────────────────────────────
// Body (flag):     { configId, action: "flag",     flag: AllowedFlag,   value: boolean }
// Body (schedule): { configId, action: "schedule", schedule: DaySchedule[] }
// Body (días sin atención): { configId, action: "excepciones", excepciones: ExcepcionDeAtencion[] }
export async function POST(request: Request) {
  try {
    const session = await getSessionFromRequest(request)
    if (!session) {
      return NextResponse.json({ success: false, error: "No autenticado" }, { status: 401 })
    }

    const body = await request.json()
    const { configId, action } = body

    if (!configId || !action) {
      return NextResponse.json({ success: false, error: "Parámetros inválidos" }, { status: 400 })
    }

    // Verify this config belongs to the agent's tenant
    const configs = await getWhatsAppConfigsByTenant(session.tenantId)
    const config = configs.find((c) => c.id === configId)
    if (!config) {
      return NextResponse.json(
        { success: false, error: "Configuración no encontrada o no autorizada" },
        { status: 403 }
      )
    }

    // ── flag toggle ──────────────────────────────────────────────────────────
    if (action === "flag") {
      const { flag, value } = body as { flag: string; value: boolean }

      if (!ALLOWED_FLAGS.includes(flag as AllowedFlag)) {
        return NextResponse.json({ success: false, error: "Flag no permitido" }, { status: 403 })
      }
      if (typeof value !== "boolean") {
        return NextResponse.json({ success: false, error: "Valor inválido" }, { status: 400 })
      }

      await setClientFeatureFlags(configId, { [flag]: value })
      const updated = await getClientFeatureFlags(configId)

      // 25/8/2026 (pedido de Nicolás): el Panel de Atención Treelan Iris es el
      // control maestro. Si la clínica apaga "Atención Humana" acá, cualquier
      // sesión individual que haya quedado abierta (pending o in_progress) se
      // cierra automáticamente y vuelve a la IA — sin intervención manual de
      // los administradores de Treelan.
      if (flag === "humanSupport" && value === false) {
        try {
          const { closedCount } = await closeAllActiveSessionsForConfig(configId)
          if (closedCount > 0) {
            console.log(
              `[API Support Settings] Atención humana desactivada para ${configId}: ${closedCount} sesión(es) cerrada(s) automáticamente`,
            )
          }
        } catch (error) {
          console.error("[API Support Settings] Error en cierre automático de sesiones:", error)
        }
      }

      return NextResponse.json({
        success: true,
        humanSupport: updated.humanSupport ?? false,
        humanSupportOfferToPatient: updated.humanSupportOfferToPatient ?? false,
      })
    }

    // ── schedule update ──────────────────────────────────────────────────────
    if (action === "schedule") {
      const { schedule } = body as { schedule: DaySchedule[] }

      if (!Array.isArray(schedule)) {
        return NextResponse.json({ success: false, error: "Horario inválido" }, { status: 400 })
      }

      await setHumanSupportSchedule(configId, schedule)
      return NextResponse.json({ success: true, schedule })
    }

    // ── días sin atención (feriados, vacaciones) ────────────────────────────
    //
    // Se manda la lista entera y reemplaza a la guardada, igual que el horario.
    // Nada de "agregar uno" y "borrar uno": con dos operaciones habría que
    // decidir qué pasa cuando dos personas del mismo equipo editan a la vez, y
    // la respuesta —la última pantalla que guardó manda— es justo lo que hace
    // una lista completa sin pedir nada.
    if (action === "excepciones") {
      const { excepciones } = body

      if (!Array.isArray(excepciones)) {
        return NextResponse.json(
          { success: false, error: "Lista de días inválida" },
          { status: 400 },
        )
      }

      // Un año de feriados más las vacaciones no llega a cincuenta. El tope
      // está para que un error de la pantalla no escriba una lista enorme en
      // Redis, no porque haya un caso que lo necesite.
      if (excepciones.length > 200) {
        return NextResponse.json(
          { success: false, error: "Demasiados días cargados" },
          { status: 400 },
        )
      }

      // `setExcepcionesDeAtencion` normaliza —descarta lo que no es fecha, da
      // vuelta los rangos al revés, fusiona los solapados— y devuelve lo que
      // quedó guardado. Se responde ESO y no lo que vino: así la pantalla
      // muestra lo mismo que el bot va a leer.
      const guardadas = await setExcepcionesDeAtencion(configId, excepciones)
      return NextResponse.json({ success: true, excepciones: guardadas })
    }

    return NextResponse.json({ success: false, error: `Acción no válida: ${action}` }, { status: 400 })
  } catch (error: any) {
    console.error("[API Support Settings POST] Error:", error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}
