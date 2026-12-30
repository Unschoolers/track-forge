import type { UiControllerPort } from '@/ui/uiHostPorts'
import type { PlaygroundPanel } from '@/ui/playground/panel'

/** Keep the editor, its rules and artwork out of the ordinary race dependency path. */
export class PlaygroundLauncher {
  panel?: PlaygroundPanel

  async open(controller: UiControllerPort, notify: (message: string) => void): Promise<void> {
    const { overlay, playgroundAuthor } = controller.snapshot()
    if (!playgroundAuthor) return
    try {
      const { PlaygroundPanel } = await import('../playground/panel')
      if (controller.snapshot().overlay !== overlay || !controller.snapshot().playgroundAuthor) return
      this.panel ??= new PlaygroundPanel()
      controller.dispatch({ type: 'open-editor-menu', section: 'playground' })
    } catch (error) {
      console.error('Cannot open Playground.', error)
      if (controller.snapshot().overlay === overlay) notify('Could not load Playground. Try again.')
    }
  }
}
