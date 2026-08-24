import { callPageStore, callPageStoreActions } from '../../stores/callPageStore'
import { FilePicker } from '../FilePicker'
import type { TaskInput } from '../../types/workflow'

interface FileFieldProps {
  input: TaskInput
}

export const FileField = (props: FileFieldProps) => {
  // Resolve the picker's default folder, optionally based on the selected 'type' value
  const resolveDefaultFolder = () => {
    const byType = props.input.defaultFolderByType
    const selectedType = callPageStore.inputs['type'] as string | undefined
    return (selectedType && byType?.[selectedType]) || props.input.defaultFolder
  }

  return (
    <div class="input-group">
      <FilePicker
        value={callPageStore.inputs[props.input.name] || ''}
        onChange={(path) =>
          callPageStoreActions.handleInputChange(props.input.name, path)
        }
        label={props.input.label}
        required={props.input.required}
        defaultFolder={resolveDefaultFolder()}
      />
    </div>
  )
}
