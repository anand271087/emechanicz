-- Requirement questions per kind of work (fixture / ATE / custom solution), each with an example, an answer type
-- (text, date, yes / no, choice) and, for some, files attached to the question.
alter table pursuit_files add column if not exists question text not null default '';

update app_settings set value = '{
 "fixture": [
  {
   "key": "dut",
   "q": "Part / product to be tested (DUT) and its variants",
   "hint": "e.g. PCB name or project name; upload a photo of the PCB",
   "kind": "text",
   "options": [],
   "upload_kind": "requirement"
  },
  {
   "key": "tests",
   "q": "Tests to be done (functional, electrical, leak, dimensional…)",
   "hint": "e.g. Functional with top and bottom access, or top access only",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "fixtures",
   "q": "Number of fixtures / do we need a custom or standard rack",
   "hint": "e.g. 2 fixtures, standard rack",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "spec",
   "q": "BOM or test specification given by the customer",
   "hint": "e.g. BOM given, test spec not given; upload what they sent",
   "kind": "text",
   "options": [],
   "upload_kind": "bom"
  },
  {
   "key": "samples",
   "q": "Customer drawings, 3D models or samples received",
   "hint": "e.g. PCB received, or we need to give a concept drawing",
   "kind": "text",
   "options": [],
   "upload_kind": "drawing"
  },
  {
   "key": "operation",
   "q": "Operation",
   "hint": "e.g. Manual",
   "kind": "choice",
   "options": [
    "Manual",
    "Semi-automatic",
    "Automatic"
   ],
   "upload_kind": ""
  },
  {
   "key": "interfaces",
   "q": "Interfaces: PLC, software, barcode, data logging",
   "hint": "e.g. LabVIEW program",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "safety",
   "q": "Standards and safety requirements",
   "hint": "e.g. Light curtain, sensor switches",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "delivery",
   "q": "Delivery expected by",
   "hint": "",
   "kind": "date",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "install",
   "q": "Installation, training and documents needed",
   "hint": "",
   "kind": "yesno",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "decision",
   "q": "Decision maker and competitors",
   "hint": "e.g. NCN, Mridiani",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  }
 ],
 "ate": [
  {
   "key": "dut",
   "q": "Product / board to be tested (DUT) and its variants",
   "hint": "e.g. PCB name or project name; upload a photo of the board",
   "kind": "text",
   "options": [],
   "upload_kind": "requirement"
  },
  {
   "key": "tests",
   "q": "Tests and measurements to be done",
   "hint": "e.g. Functional test, power-on current, boundary scan",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "stations",
   "q": "Number of stations / do we need a custom or standard rack",
   "hint": "e.g. 1 station, custom rack",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "spec",
   "q": "Test specification or BOM given by the customer",
   "hint": "e.g. Test spec given, BOM not given; upload what they sent",
   "kind": "text",
   "options": [],
   "upload_kind": "bom"
  },
  {
   "key": "samples",
   "q": "Customer drawings, 3D models or samples received",
   "hint": "e.g. 2 sample boards received",
   "kind": "text",
   "options": [],
   "upload_kind": "drawing"
  },
  {
   "key": "instruments",
   "q": "Instruments and hardware needed",
   "hint": "e.g. NI PXI, DMM, power supply: theirs or ours",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "software",
   "q": "Program / software",
   "hint": "e.g. LabVIEW, TestStand or Python; who keeps the source code",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "operation",
   "q": "Operation",
   "hint": "e.g. Manual",
   "kind": "choice",
   "options": [
    "Manual",
    "Semi-automatic",
    "Automatic"
   ],
   "upload_kind": ""
  },
  {
   "key": "interfaces",
   "q": "Interfaces: PLC, MES, barcode, data logging",
   "hint": "e.g. Barcode scan, results to their MES",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "safety",
   "q": "Standards and safety requirements",
   "hint": "e.g. Light curtain, sensor switches",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "delivery",
   "q": "Delivery expected by",
   "hint": "",
   "kind": "date",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "install",
   "q": "Installation, training and documents needed",
   "hint": "",
   "kind": "yesno",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "decision",
   "q": "Decision maker and competitors",
   "hint": "e.g. NCN, Mridiani",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  }
 ],
 "custom": [
  {
   "key": "what",
   "q": "What is to be built or supplied",
   "hint": "e.g. 19-inch rack with drawers; upload a photo or sketch",
   "kind": "text",
   "options": [],
   "upload_kind": "requirement"
  },
  {
   "key": "size",
   "q": "Size, quantity and finish",
   "hint": "e.g. 42U, 2 nos, powder-coated grey",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "spec",
   "q": "Drawing or specification given by the customer",
   "hint": "e.g. Drawing given; upload it",
   "kind": "text",
   "options": [],
   "upload_kind": "drawing"
  },
  {
   "key": "samples",
   "q": "Samples or existing unit received",
   "hint": "e.g. Old rack to be reworked is at our site",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "safety",
   "q": "Standards and safety requirements",
   "hint": "e.g. Light curtain, sensor switches",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "delivery",
   "q": "Delivery expected by",
   "hint": "",
   "kind": "date",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "install",
   "q": "Installation, training and documents needed",
   "hint": "",
   "kind": "yesno",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "decision",
   "q": "Decision maker and competitors",
   "hint": "e.g. NCN, Mridiani",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  }
 ]
}'::jsonb where key = 'pursuit_checklist';
insert into app_settings (key, value) select 'pursuit_checklist', '{
 "fixture": [
  {
   "key": "dut",
   "q": "Part / product to be tested (DUT) and its variants",
   "hint": "e.g. PCB name or project name; upload a photo of the PCB",
   "kind": "text",
   "options": [],
   "upload_kind": "requirement"
  },
  {
   "key": "tests",
   "q": "Tests to be done (functional, electrical, leak, dimensional…)",
   "hint": "e.g. Functional with top and bottom access, or top access only",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "fixtures",
   "q": "Number of fixtures / do we need a custom or standard rack",
   "hint": "e.g. 2 fixtures, standard rack",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "spec",
   "q": "BOM or test specification given by the customer",
   "hint": "e.g. BOM given, test spec not given; upload what they sent",
   "kind": "text",
   "options": [],
   "upload_kind": "bom"
  },
  {
   "key": "samples",
   "q": "Customer drawings, 3D models or samples received",
   "hint": "e.g. PCB received, or we need to give a concept drawing",
   "kind": "text",
   "options": [],
   "upload_kind": "drawing"
  },
  {
   "key": "operation",
   "q": "Operation",
   "hint": "e.g. Manual",
   "kind": "choice",
   "options": [
    "Manual",
    "Semi-automatic",
    "Automatic"
   ],
   "upload_kind": ""
  },
  {
   "key": "interfaces",
   "q": "Interfaces: PLC, software, barcode, data logging",
   "hint": "e.g. LabVIEW program",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "safety",
   "q": "Standards and safety requirements",
   "hint": "e.g. Light curtain, sensor switches",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "delivery",
   "q": "Delivery expected by",
   "hint": "",
   "kind": "date",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "install",
   "q": "Installation, training and documents needed",
   "hint": "",
   "kind": "yesno",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "decision",
   "q": "Decision maker and competitors",
   "hint": "e.g. NCN, Mridiani",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  }
 ],
 "ate": [
  {
   "key": "dut",
   "q": "Product / board to be tested (DUT) and its variants",
   "hint": "e.g. PCB name or project name; upload a photo of the board",
   "kind": "text",
   "options": [],
   "upload_kind": "requirement"
  },
  {
   "key": "tests",
   "q": "Tests and measurements to be done",
   "hint": "e.g. Functional test, power-on current, boundary scan",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "stations",
   "q": "Number of stations / do we need a custom or standard rack",
   "hint": "e.g. 1 station, custom rack",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "spec",
   "q": "Test specification or BOM given by the customer",
   "hint": "e.g. Test spec given, BOM not given; upload what they sent",
   "kind": "text",
   "options": [],
   "upload_kind": "bom"
  },
  {
   "key": "samples",
   "q": "Customer drawings, 3D models or samples received",
   "hint": "e.g. 2 sample boards received",
   "kind": "text",
   "options": [],
   "upload_kind": "drawing"
  },
  {
   "key": "instruments",
   "q": "Instruments and hardware needed",
   "hint": "e.g. NI PXI, DMM, power supply: theirs or ours",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "software",
   "q": "Program / software",
   "hint": "e.g. LabVIEW, TestStand or Python; who keeps the source code",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "operation",
   "q": "Operation",
   "hint": "e.g. Manual",
   "kind": "choice",
   "options": [
    "Manual",
    "Semi-automatic",
    "Automatic"
   ],
   "upload_kind": ""
  },
  {
   "key": "interfaces",
   "q": "Interfaces: PLC, MES, barcode, data logging",
   "hint": "e.g. Barcode scan, results to their MES",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "safety",
   "q": "Standards and safety requirements",
   "hint": "e.g. Light curtain, sensor switches",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "delivery",
   "q": "Delivery expected by",
   "hint": "",
   "kind": "date",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "install",
   "q": "Installation, training and documents needed",
   "hint": "",
   "kind": "yesno",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "decision",
   "q": "Decision maker and competitors",
   "hint": "e.g. NCN, Mridiani",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  }
 ],
 "custom": [
  {
   "key": "what",
   "q": "What is to be built or supplied",
   "hint": "e.g. 19-inch rack with drawers; upload a photo or sketch",
   "kind": "text",
   "options": [],
   "upload_kind": "requirement"
  },
  {
   "key": "size",
   "q": "Size, quantity and finish",
   "hint": "e.g. 42U, 2 nos, powder-coated grey",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "spec",
   "q": "Drawing or specification given by the customer",
   "hint": "e.g. Drawing given; upload it",
   "kind": "text",
   "options": [],
   "upload_kind": "drawing"
  },
  {
   "key": "samples",
   "q": "Samples or existing unit received",
   "hint": "e.g. Old rack to be reworked is at our site",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "safety",
   "q": "Standards and safety requirements",
   "hint": "e.g. Light curtain, sensor switches",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "delivery",
   "q": "Delivery expected by",
   "hint": "",
   "kind": "date",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "install",
   "q": "Installation, training and documents needed",
   "hint": "",
   "kind": "yesno",
   "options": [],
   "upload_kind": ""
  },
  {
   "key": "decision",
   "q": "Decision maker and competitors",
   "hint": "e.g. NCN, Mridiani",
   "kind": "text",
   "options": [],
   "upload_kind": ""
  }
 ]
}'::jsonb
where not exists (select 1 from app_settings where key = 'pursuit_checklist');
