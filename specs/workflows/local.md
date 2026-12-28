# Local workflows

## WW QC

### Event Trigger

#### Event

- watch email GMAIL_1

#### Trigger Condition

condition 1:

- the subject is like one of the follwoing:
  - for lab CARO: "... CARO ... Work Order ... Project ...", and does not contain the word "login"
  - for lab ALS: "... for ALS Workorder : {work order} | Your Reference: {project}"
- there are 2 attachments, 1 excel file and 1 pdf

condition 2:

- the subject is like "Lab Report Upload Successful (Lab: {lab name}, Lab Report ID: {lab report id})"

#### WF Input

- lab name
- the path of the pdf or excel file

### Tasks

- only continue when both conditions are triggered (lab name from condition 2 starts with  lab name from condition 1, work order matches lab report id). If one is triggered first, save the info to db. And everytime a condition is triggered, check the db to see if the other one is already triggered
- for CARO:
  - PDF to Htmls
  - Parse All QC Htmls (as H):
    - in the html folder
    - contains a <p> with content <b>TEST RESULTS</b>
- for ALS:
  - Parse ALS COA
- Generate report with H.metadata.labReportId
- Parse QC Excel with H.metadata.labReportId (as E)
- if E is not null, perform QC check with H.analytes and E.analytes
- send email:
  - sender: GMAIL_1
  - receiver: GMAIL_1
  - subject: QC result for {H.metadata.labReportId}
  - body: the QC check differences, grouped by difference type:
    - "Analyte code check – “Lab analyte name” (possible match “Wireless Water analyte name”)": pairs of missing analytes - a missing_in_list2 item paired with a missing_in_list1 item that shares the same lab sample id and category (they likely refer to the same analyte under different names). Show one entry per pair with an additional field for the possible match from the other list
    - "Sampling location code check – “Client Sample ID” vs “Sampling Location Name”": the client sample id mismatches, listed once per sample instead of once per analyte: {lab sample id} / "{client sample id}" vs "{sampling location name}"
    - "Different {field}": the other field-level mismatches (original type mismatch), grouped by field, where field is a friendly name (Result, Date, Time, Unit, ...)
  - attachment: the pdf file, the generated report

## HTML Extract

### Input

- url
- list selector
- mapping (text area, 10 lines, initial value '{}')

### Tasks

- Extract by Mapping (url, list selector, mapping)

### Output

- the list of O or not found error

## KS Cut

### Input

- path: file picker, default folder is C:\T\ks
- trim start (initial value 0.133)
- trim end (initial value 3.508)

### Tasks

- if file path is a folder, get all '.mp4' files in the folder (ignore sub folders), and do the following for each file sequentially
- ffprobe duration (file path)
- ffmpeg cut (selected file path, start: trim start || 0, end: duration - (trim end || 0))

### Output

- output successful/error info after each file is done

## Comfy fsv

### Input

- type (radio button): fsv, fsvr, fsi, ltx-rc (default fsv)
- scope: file or folder path (file picker, default folder is C:\T\ks for fs*, C:\T\fg\v\!rc for ltx-rc, fill in the default value when page loads and on type change)
- count (radio button): 1, 2, 3 (default 1)
- order (radio button): large-small, left-right (default large-small)
- additional prompt (text area, 5 lines)

### Tasks

- if scope is folder:
  - get all files in the folder (ignore sub folders)
  - get folder name from the folder path
- do the following for each file sequentially
  - get file name from the file path, including extension
  - target file name = '{type}-{file name}'
  - target folder = C:\T\fg\{x} or C:\T\fg\{x}\{folder name} for folder scope (when the folder name is chinese, convert it to pinying), where x is "v" for fs*, "rc" for ltx-rc
  - if the target file does not exist in the target folder, do the following:
  - copy the file to \\nan-ai\aic\Software\comfy\ComfyUI\input
  - faces = count == 2 ? '0,1' : count == 3 ? '0,1,2' : '0'
  - comfy runWorkflow
    - workflow path: /utils/comfy/{type}.json
    - params (type = fsv):
      - '47.inputs.video': file name
      - '41.inputs.input_faces_index': faces
      - '41.inputs.input_faces_order': order
    - params (type = fsvr):
      - '45.inputs.video': 'ComfyUI/input/{file name}'
    - params (type = ltx-rc):
      - '5470.inputs.video': '{file name}' (VHS_LoadVideoFFmpeg resolves it inside ComfyUI's input dir, so no "ComfyUI/input/" prefix)
      - '5322.inputs.value': if face count is more than 1, then replace single person expression with plural expression, e.g., "the boy" -> "{face count} boys", "him" -> "them", "his" -> "their"... otherwise keep the existing value. if there is additional prompt, append it to the current prompt
    - output key:
      - 'images:31' (type = fs*)
      - 'images:5468' (type = ltx-rc)
  - show job info (file being processed, face count, prompt...) and progress ({n}/{total}) on UI
  - when the workflow is finished:
    - rename the generated file to target file name
    - move the generated file to target folder
    - use ffmpeg (command line) to remove the comment of the new video
    - delete the file which was copied to the input folder ealier

### Output

- output the generated file name


## KBJ Watch

### Trigger Condition

- folder: C:\T\d
- type: new file added

### Tasks

- if the new file is an mp4 and name in the format "KBJ-{id} kbj{id}_{username (lower case)}_{date} - {username}.mp4", move it to C:\T\d\live\{username}\"{username} - kbj-{id}.mp4", if existing, don't override, append " - {n+1}" to the end of the file name
