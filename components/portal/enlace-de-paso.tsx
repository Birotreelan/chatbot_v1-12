"use client"

/**
 * Un enlace que avisa que está trabajando (30/9/2026).
 *
 * ── Por qué `loading.tsx` no alcanza ───────────────────────────────────────
 *
 * El portal tiene un límite de Suspense —`app/p/[token]/loading.tsx`— que
 * muestra un esqueleto mientras el servidor responde. Funciona en la primera
 * carga y no hace nada en los pasos siguientes, y el motivo es que TODOS los
 * pasos son la misma ruta: `/p/[token]` con otra query string. Next no
 * remonta el segmento cuando sólo cambian los parámetros, así que el límite
 * no se vuelve a disparar y la pantalla se queda como está.
 *
 * El resultado, que es lo que se reportó: el paciente toca "Un profesional en
 * particular", el servidor tarda unos segundos en traer la lista de la
 * clínica, y en la pantalla no pasa absolutamente nada. Vuelve a tocar.
 *
 * ── La señal va en lo que tocó ─────────────────────────────────────────────
 *
 * `startTransition` + `router.push` deja `pendiente` en true hasta que llega
 * la pantalla nueva. Se usa para marcar LA opción que el paciente tocó, no
 * para tapar todo con un spinner: así ve que el sistema registró su toque, y
 * cuál fue.
 *
 * Sigue siendo un `<a>` de verdad, con su `href`: el botón "atrás" del
 * teléfono lo entiende, se puede abrir en otra pestaña, y si el JavaScript no
 * llegó a cargar el clic navega igual por el camino de siempre.
 */

import { useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

export function EnlaceDePaso({
  href,
  className,
  children,
}: {
  href: string
  className?: string
  children: ReactNode
}) {
  const router = useRouter()
  const [pendiente, iniciarTransicion] = useTransition()

  return (
    <Link
      href={href}
      onClick={(evento) => {
        // Los clics con modificadores —rueda, Ctrl, Cmd— abren en otra
        // pestaña. Interceptarlos rompería eso sin ganar nada.
        if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.button !== 0) return

        evento.preventDefault()
        iniciarTransicion(() => router.push(href))
      }}
      aria-busy={pendiente || undefined}
      className={cn(className, pendiente && "opacity-70")}
    >
      {children}
      {/**
       * `ml-2` y no `ml-auto` (16/12/2026).
       *
       * El margen automático se come todo el espacio libre de la fila, y eso
       * PISA al `justify-center` del contenedor: en el botón "Sí, continuar"
       * —`flex w-full items-center justify-center`— el texto saltaba al borde
       * izquierdo apenas aparecía el spinner. Es lo que reportó Nicolás como
       * "rotura de los elementos del botón".
       *
       * El `ml-auto` estaba pensado para las filas de opciones, donde deja el
       * spinner contra el borde derecho. Eso ahora lo resuelve la fila misma
       * —su texto crece y empuja— en vez de pedírselo al spinner: ver
       * `elegir-filtro.tsx`. Así este componente tiene UNA regla que sirve
       * para las dos formas, en vez de una que funciona en una y rompe la
       * otra.
       */}
      {pendiente && (
        <Loader2
          className="ml-2 h-5 w-5 shrink-0 animate-spin text-muted-foreground"
          aria-label="Cargando"
        />
      )}
    </Link>
  )
}
