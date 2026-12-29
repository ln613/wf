# ww tasks

## Generate Report

### Input

- lab report id *
- lab name *

### Action

- Open browser window (chrome, Host/Account/LogOn?ReturnUrl=%2fmain)
- Enter text ('#username', WW_LAB)
- Enter text ('#password', WW_LAB_PASSWORD)
- Click ('button.filter')
- Wait 3 seconds
- Navigate to HOST/labarchive
- Select the lab and open the report. Selecting a lab from '#Clients' navigates back to the main page, so after selecting, navigate to HOST/labarchive again to reach the selected lab's archive:
  - if lab name = "CARO", LAB = "CARO Analytical Services"
  - if lab name = "ALS", try LAB = "ALS Burnaby"/"ALS Calgary"/"ALS Edmonton" one by one until the search is successful
  - for each LAB:
    - Select from dropdown ('#Clients', LAB) (wait for the navigation to settle - this lands on the main page)
    - Click ('a.mainbutton_bg[href="/labarchive"]') on the main page to go to the lab archive (navigating to the URL directly would reset the lab back to the default; wait for '#txtSearch1' to be ready)
    - Enter text ('#txtSearch1', lab report id)
    - Click ('a[title="Search"]')
    - Wait 3 seconds
    - find the element 'a[href^="/LabArchive/SummaryView/"]'. If found, Click it and stop. If not found, try the next LAB (ALS only)
- Wait for the download to finish
- Close the browser

HOST = dev mode ? http://localhost : qa mode ? https://waterqualitydata.net : https://wirelesswater.com

## Parse QC Html

### Input

- html content *

### Action

- find all <p> elements, sort them by top then left (top and left values are on the style attribute, allow +1/-1 tolerance)
- group them by top
- for each group, get the text value of each <p>, then:
  - ignore the group if first item in group is "TEST RESULTS", "Analyte", "Page ..." or "Rev ..."
  - if the group is
    - "REPORTED TO", "...", "WORK ORDER", "..." or
    - "PROJECT", "...", "REPORTED", "..."
    extract the key/value pairs as the metadata. Key mapping: "REPORTED TO" -> clientName, "WORK ORDER" -> labReportId
  - if the group has only 1 item:
    - if ", Continued" is at the end of the text, remove it from the text
    - if it is in the format "{clientSampleId} ({labSampleId}) | Matrix: {matrix} | Sampled: {collectionDate} {collectionTime (optional)}", extract the info into an object and set it as the current Sample Info. ", Continued" could be at the end of the text, which should be ignored
    - otherwise, set it as the current Category
  - if the group is in the format Analyte, Result, RL, Units, Analyzed, Qualifier (optional), add it (as an object, with unit = Units, category = current Category and sampleInfo as the current Sample Info) to the Analyte list
  - order the Analyte list by sampleInfo.labSampleId then category then analyte name

### Output

- return the Analyte list and the metadata

## Parse All QC Htmls

### Input

- a folder *
- a filter function

### Action

- get all html files in the folder, filtered by the filter function
- for each file, get the file content and call the Parse QC Html task
- combine the analyte list (sort by sampleInfo.labSampleId then category then analyte name)
- merge the metadata

### Output

- return the Analyte list and the metadata


## Parse ALS COA

### Input

- the ALS COA excel file *

### Action

- go to the "Results Summary" worksheet
- get labReportId from A1 "Results Summary {labReportId}"
- get clientName from B4 "..., {clientName}"
- for each column c starting from column D
  - create sampleInfo object:
    - clientSampleId = {c}9
    - labSampleId = {c}12
    - collectionDate = {c}10
    - collectionTime = {c}11
    - matrix: "Sub-Matrix: {matrix}" from {c}13
  - for each row r after row 13, create an analyte object and add it to the Analyte list:
    - if A{r} is "Qualifier Legend", stop processing the rest of the rows (it marks the start of the footer section)
    - ignore the row if A{r} contains "filtration location" (case insensitive)
    - if A{r} is in the format "{category} (Matrix: {matrix})", set category as the current Category. Ignore the whole category (skip all analytes under it) if the category name contains "Extraction Standards" or "Cleanup Standards"
    - if A{r} is not empty and the current category is not ignored, set
      - analyte = A{r}
      - unit = C{r}
      - category = current category
      - rl = B{r}
      - result = {c}{r}
      - sampleInfo = the sampleInfo object for column c
- order the Analyte list by sampleInfo.labSampleId then category then analyte name

### Output

- return the Analyte list and the metadata


## Parse QC Excel

### Input

- lab report id *

### Action

- find the latest excel file in the download folder with the name "{lab report id} summary archive{...}.xlsx" (the ... part can be empty or anything). if not found or the date of the file is over 1 minute old, return null
- in the first worksheet:
  - find the first empty row (R1)
  - extract the info before R1 as metadata (col A is key, col b is value). Key mapping: "Client Name: " -> clientName, "Lab Name: " -> labName, "Lab Report ID: " -> labReportId, "Lab Report Name: " -> labReportName
  - the worksheet may contain multiple report blocks stacked vertically (each block has its own sample info header and its own set of samples). For each block:
    - find the row with col A = "Analyte", col b = "Unit", col c = "Analytical Method" (R2)
    - for each col starting from col D, extract the sample info from the block's sample info rows (the contiguous rows just above R2 whose col A is one of the sample info keys; col A to C is a single merged key cell). Key mapping: "Client Sample ID" -> clientSampleId, "Lab Sample ID" -> labSampleId, Matrix -> matrix, "Sampling Location Code" -> samplingLocationCode, "Sampling Location Name" -> samplingLocationName, "Lab Sample Comment"/"Client Sample Comment" -> labSampleComment, "Sample Code" -> sampleCode, "Date Sampled" -> collectionDate, "Time Sampled (24h)" -> collectionTime
    - for the rows after R2 (until the next block's sample info header, or the end of the sheet):
      - ignore if it's empty, or the first cell is "Lab Results"
      - if only the first cell has value, set the value as the current Category
      - for each sample info, create an analyte object with analyte (col A), unit (col B), result (the col where the sample info is from), category (the current Category), sample info
  - put all the analytes from all blocks into a big list, sort by sampleInfo.labSampleId then category then analyte name

### Output

- return the Analyte list and the metadata

## QC Check

### Input

- analyte list 1 *
- analyte list 2 *

### Action

- compare the 2 analyte list, report all different, mismatch or missing values or nodes
- rules for comparison:
  - all comparisons are case-insensitive
  - ignore the follwoing fields: rl, analyzed, qualifier, sampleInfo.samplingLocationCode, sampleInfo.samplingLocationName, sampleInfo.labSampleComment, sampleInfo.sampleCode
  - for the result field: "< {value}" = "<{value}"
  - for the collectionDate field: it can be in these formats, "yyyy-MM-dd", "dd-MMM-yy" and "dd-MMM-yyyy" (2-digit year, e.g. "26", means 2026)
  - for all fields: blank text is the same as a missing value (blank vs missing is not a difference)
  - for the collectionTime field: ignore the time zone, such as "MDT". Also treat "00:00" as no value (equal to a missing/blank time)
  - for the unit field:
    - no difference regardless of the value for analyte ph
    - "µg/L" = "μg/L"
  - for the analyte field:
    - ignore case
    - ignore the analyte if the name starts with "Surrogate:"
    - "... + ..." = "...+..."
    - "... & ..." = "... and ..."
    - "{analyte}, {type}" = "{analyte}, {type} as ..." = "{analyte}, {type} (as ...)" = "{analyte} ({type})" = "{analyte} ({type}, as ...)" = "{analyte} ({type}, by ...)" = "{type} {analyte}" = , type can be "dissolved" or "total", "as ..."/"by ..." is optional
    - "{analyte}, {type}, {text}" = "{type} {analyte}, {text}", type can be "dissolved" or "total", {text} should match
    - "conductivity" = "conductivity (ec)"
    - "methyl tert-butyl ether" = "methyl tert-butyl ether (MTBE)"
    - "Phosphorus, Total (as P)" under category "General Parameters" in list 1 = "Phosphorus (total, APHA 4500-P)" under category "General Parameters" in list 2
    - "{A}, {P}-{N}-" = "{P}-{N}-{A}", where A is the analyte name (Dichloropropylene), N is a comma separated number list (1,2,3-) and P is a prefix (trans)", P is optional, so "Dichloropropylene, trans-1,3-" = "trans-1,3-Dichloropropylene", "Dichloroethane, 1,1-" = "1,1-Dichloroethane"
    - sampleInfo.clientSampleId in list 1 should match sampleInfo.samplingLocationName in list 2 after removing spaces in both strings (e.g., "MP 1 A" = "MP1A"). If sampleInfo.samplingLocationName is double pipe "||" separated, this rule passes on any match

### Output

- the comparison result