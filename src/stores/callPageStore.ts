import { createStore } from 'solid-js/store';
import { runWorkflow, runTask, getWorkflowProgress, type WorkflowProgress } from '../utils/api'
import type { SelectedItem, TaskInput } from '../types/workflow'

export interface CallPageStoreState {
  inputs: Record<string, string>;
  result: unknown;
  loading: boolean;
  error: string | null;
  dropdownOptions: Record<string, string[]>;
  loadingOptions: Record<string, boolean>;
  progress: WorkflowProgress | null;
}

const getInitialState = (): CallPageStoreState => ({
  inputs: {},
  result: null,
  loading: false,
  error: null,
  dropdownOptions: {},
  loadingOptions: {},
  progress: null,
})

export const [callPageStore, setCallPageStore] = createStore<CallPageStoreState>(getInitialState())

export const callPageStoreActions = {
  initializeItem: (item: SelectedItem) => {
    // Set default values based on item inputs
    const newInputs: Record<string, string> = {};
    
    item.inputs.forEach((input) => {
      // Set default value for radio buttons
      if (input.type === 'radio' && input.options && input.options.length > 0) {
        const defaultValue = String(input.default || input.options[0].value);
        if (!callPageStore.inputs[input.name]) {
          newInputs[input.name] = defaultValue;
        }
      }
      // Set default value for string/text/number inputs
      if ((input.type === 'string' || input.type === 'text' || input.type === 'number' || !input.type) && input.default !== undefined) {
        if (!callPageStore.inputs[input.name]) {
          newInputs[input.name] = String(input.default);
        }
      }
      // Pre-fill file inputs with their default folder when the page loads
      if (input.type === 'file' && input.defaultFolder) {
        if (!callPageStore.inputs[input.name]) {
          newInputs[input.name] = input.defaultFolder;
        }
      }
    });

    if (Object.keys(newInputs).length > 0) {
      setCallPageStore('inputs', prev => ({ ...prev, ...newInputs }));
    }
  },

  loadDropdownOptions: async (input: TaskInput) => {
    if (!input.optionsApi) return;

    const taskNameMap: Record<string, string> = {
      ollamaList: 'Ollama List',
    };

    const taskName = taskNameMap[input.optionsApi] || input.optionsApi;
    setCallPageStore('loadingOptions', input.name, true);

    try {
      const options = await runTask(taskName);
      const optionsList = Array.isArray(options) ? options : [];
      setCallPageStore('dropdownOptions', input.name, optionsList);

      // Set default value if available
      if (optionsList.length > 0) {
        const defaultValue = input.default
          ? optionsList.find((opt) => opt.includes(String(input.default))) || optionsList[0]
          : optionsList[0];
        
        if (!callPageStore.inputs[input.name]) {
          setCallPageStore('inputs', input.name, defaultValue);
        }
      }
    } catch (err) {
      console.error(`Failed to load options for ${input.name}:`, err);
      setCallPageStore('dropdownOptions', input.name, []);
    } finally {
      setCallPageStore('loadingOptions', input.name, false);
    }
  },

  handleInputChange: (name: string, value: string) => {
    setCallPageStore('inputs', name, value);
  },

  // Fill file inputs that have a per-type default folder with the folder for the current
  // 'type' selection (used to keep the scope in sync on page load and on type change)
  syncTypeDependentFolders: (item: SelectedItem) => {
    const selectedType = callPageStore.inputs['type'];
    if (!selectedType) return;
    item.inputs.forEach((input) => {
      const folder = input.defaultFolderByType?.[selectedType];
      if (input.type === 'file' && folder) {
        setCallPageStore('inputs', input.name, folder);
      }
    });
  },

  handleCall: async (itemKey: string) => {
    let pollId: ReturnType<typeof setInterval> | undefined;
    try {
      setCallPageStore({ loading: true, error: null, result: null, progress: null });

      // Poll the server for live job progress while the workflow runs
      pollId = setInterval(async () => {
        try {
          const { progress } = await getWorkflowProgress();
          setCallPageStore('progress', progress);
        } catch {
          // ignore transient polling errors
        }
      }, 1000);

      const response = await runWorkflow(itemKey, callPageStore.inputs);
      setCallPageStore({ result: response, loading: false });
    } catch (err) {
      setCallPageStore({
        error: err instanceof Error ? err.message : 'Failed to execute',
        loading: false,
      });
    } finally {
      if (pollId) clearInterval(pollId);
      setCallPageStore('progress', null);
    }
  },

  reset: () => {
    setCallPageStore(getInitialState())
  },
};