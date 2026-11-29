import { AI_COMPUTATION_TOOLS } from './cad-ai-computation-contract.js';
// This contract exposes the application's geometry workers, never Electron,
// filesystem, providers, credentials, shell commands or arbitrary IPC.
const alias = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$' };
export const AI_PROGRAM_SCHEMAS = [
  {
    type: 'object',
    additionalProperties: false,
    required: ['op', 'engine', 'operation'],
    properties: {
      op: { const: 'tool' },
      engine: { enum: ['cad', 'mesh', 'converter', 'app', 'freecad'] },
      operation: { type: 'object', minProperties: 1 },
      as: alias,
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['op', 'code'],
    properties: {
      op: { const: 'script' },
      code: { type: 'string', minLength: 1, maxLength: 100000 },
      name: { type: 'string', maxLength: 200 },
      modules: { type: 'object', maxProperties: 32, additionalProperties: { type: 'string', maxLength: 1000000 } },
    },
  },
  {
    type: 'object',
    additionalProperties: false,
    required: ['op', 'code'],
    properties: {
      op: { const: 'python' },
      code: { type: 'string', minLength: 1, maxLength: 100000 },
      name: { type: 'string', maxLength: 200 },
    },
  },
];
export const AI_PROGRAM_TOOLS = {
  version: 1,
  surfaceModeling: {
    purpose:
      'Boundary surfaces, G0 transitions, sewing and planar/outer-cylinder polygon embossing or pockets are available in the desktop CAD tools. The same native FreeCAD Python API is available to every configured provider. Preserve originals and use ordinary unapplied Preview/Apply with one Undo.',
    boundaries:
      'The surface tool builds an exact bicubic Coons patch from four ordered closed cubic Bezier boundaries, with explicit material height and direction. This is directional height, not normal wall thickness. FreeCAD uses a BezierSurface, explicit translated caps and ruled side faces, then native sewing and solid/BOP/STEP checks. Open surfaces are retained inside the archived construction, not imported as pretend solids.',
    transitions:
      'Two separated outer wires without inner loops produce a checked solid loft. Position gaps and adjacent normal angles are measured separately with bounded samples; G0 does not imply G1 or G2. Never claim tangent or curvature continuity from body validity or smooth rendering.',
    sewing:
      'Sew explicit selected native faces and require a single closed shell with zero free boundary edges before making a solid. Missing faces, disconnected shells and ambiguous selections reject; no automatic general repair promise.',
    relief:
      'Initially polygon contours with holes on planes and outer circular cylinders only. Cylinder contours must be rectilinear in the UV plane, with edges along arc or axis and rotations in90degree steps; oblique UV edges reject because STEP readback is not yet reliable. For cylinders use exact UV line segments on Part.Cylinder: local X is arc length at the source radius, Y follows its axis; height/depth is radial, less than half the radius and profile width below half the circumference. The complete mapped patch must lie inside the selected trimmed face. Other curved faces and bores reject. Validate material change, body validity and STEP readback separately.',
    archive:
      'UI-generated results archive formnaro_surfaces_v1.py and the full parameters with the FCStd. Native Depth/Thickness edits recompute the archived FeaturePython object; program rerun uses its preserved script and modules. Static copied inputs do not recreate earlier source history. Windows desktop packages from version0.114 include the pinned FreeCAD/Python runtime. No separate FreeCAD or Python installation and no runtime download are needed. A missing or damaged bundle is an error; do not silently use an external installation.',
  },
  computation: AI_COMPUTATION_TOOLS,
  freecadPython: {
    purpose:
      'Full installed FreeCAD Python API, without a modelling-function whitelist. Use this when the legacy freecad data plan lacks an operation. Available to every configured provider on Windows desktop. The bundled pinned FreeCAD runtime supplies the actual modules; discover their real members instead of inventing commands. No separate FreeCAD installation is required.',
    build:
      '{op:"tool",engine:"freecad",as:"result",operation:{kind:"build",inputs:[{name:"original",target:ROOT_ID}],script:{version:1,name:"My CAD script",code:"import Part\nresult=Part.makeBox(parameters[\"width\"],20,5)",parameters:{width:40},modules:{"helpers.py":"def radius(d): return d/2"},gui:false}}}. Exactly one script or legacy plan. Script length100000 chars, data8MiB, up to8 existing source inputs. No 128-operation limit for Python. Imports, loops, functions, classes, native FreeCAD methods and document object types are available. result must be the final native TopoShape or document object with Shape. Actual validity, closure, BOP and STEP readback are checked before import into the ordinary unapplied preview; existing result checks and one-Undo Apply remain authoritative.',
    analysis:
      '{id:"nativeMeasurement",engine:"freecad",kind:"inspect",options:{inputs:[{name:"original",target:ROOT_ID}],script:{version:1,code:"from formnaro_freecad import api\nmeasurements=api(\"Part\",\"BSpline\")"}}}. No committed model mutation. measurements must be JSON-compatible; result is optional in analysis. Full large results are retained in task files. Use the same request via await model.query("freecad","inspect",inputs=...,script=...) inside the analysis Python environment.',
    environment:
      'Predefined doc (new FreeCAD document), App/FreeCAD, Part, parameters, inputs, source_objects, source_files, workspace (private pathlib.Path). inputs[name] is the exact copied STEP Part.Shape or original STL Mesh.Mesh; STL is not automatically repaired or faceted into CAD. source_objects contains corresponding document objects. Read complete original triangles locally via the Mesh API. workspace contains only this job and supplied helper modules. Native Python and numerical Pyodide are separate runtimes: FreeCAD is imported here, NumPy/SciPy/Shapely/Trimesh measurements can run in numerical analysis and pass their measured JSON as parameters.',
    nativePackages:
      'Native CAD includes NumPy, the FreeCAD core modules and supported PySide/GUI modules. PythonOCC/OCC, ifcopenshell, vtkmodules, SciPy, pandas, SymPy and Matplotlib are not installed in the native CAD process. Use Part/FreeCAD APIs for geometry and the separate numerical analysis engine for scientific Python; pass measured JSON into native parameters. Do not confuse these two Python environments.',
    discovery:
      'Use dir(Part), help(Part.BSplineSurface), doc.supportedTypes(), App.getResourceDir(), or from formnaro_freecad import api; measurements=api("Part","Surface",80). Any installed module can be imported. The portable runtime omits the optional BIM, FEM, CAM, Idf, OpenSCAD, Robot, ReverseEngineering Inspection and Plot workbenches; do not assume those are available. Part, Sketcher, PartDesign, Mesh, MeshPart, Draft, Surface, Import, TechDraw and Points are supported by the installed runtime; unavailable optional modules report their real import error. Set script.gui:true for FreeCADGui, ImportGui or GUI-dependent workbench methods; a separate offscreen FreeCAD GUI runs in the same isolated job, without operating the user application.',
    helpers:
      'Bundled module formnaro_freecad provides inspect_shape(shape,topology=False), sew_solid(faces) for explicitly measured planar/curved faces, inside(shape,points,tolerance=1e-7,boundary=True) using exact native isInside, and api(module,search,limit). All original FreeCAD APIs remain available directly, including makeShell, sewShape, makeSolid, curve/surface construction, healing and exact point classification. A helper never proves unmeasured model fidelity.',
    parametricHistory:
      'Create actual Part::Cylinder, Part::Cone, Sketcher::SketchObject, Part::Extrusion, Part::Cut, Part::MultiFuse, PartDesign bodies/features and their dependencies in doc. Set result to the final object, then doc.recompute(). The real editable FCStd graph, complete script and parameters remain in metadata.freecadSource.script/documentBase64. Setting result to a raw shape preserves that result as Part::Feature. Re-run the saved script with fresh measured parameters for another part.',
    reuse:
      'Native scripts and helper modules are archived in the permanent shared tool library BEFORE execution, including failures, tagged FreeCAD/Native-Python. Search tools, read the full source and pass it as script.code/modules with current parameters. Do not import a native FreeCAD helper into numerical Pyodide. Host files under work/ are not automatically library tools; explicitly save generic helpers when useful. No personal dimensions belong in built-in helpers.',
    isolation:
      'A unique Windows AppContainer grants the full interpreter access to the supplied job files and installed runtime, with no network capabilities or access to unrelated user data. No Python AST/function blacklist. A Windows job kills the entire interpreter process tree on cancellation/timeout. Code never runs in the Formnaro renderer or Electron host. Credentials are not passed in the child environment. Missing isolation support is an explicit error; never fall back to executing provider Python outside the container.',
  },
  freecad: {
    command:
      '{op:"tool",engine:"freecad",as:"result",operation:{kind:"build",inputs:[{name:"original",target:ROOT_ID}],plan:{version:1,name:"Part",parameters:{width:40},steps:[{id:"body",op:"box",size:[{param:"width"},30,5]}],output:"body"}}}. Desktop only; local installed FreeCAD is discovered automatically. Up to8 source inputs and128 steps per plan. Sources exported in WORLD coordinates as STEP or STL, retained unchanged. Input names and step ids match [A-Za-z][A-Za-z0-9_]{0,63}. References always name earlier geometry steps or inputs. Numerical fields accept finite numbers in mm/degrees or {param:"name"}. No Python strings, filesystem paths, imports or arbitrary expressions. This runs inside the ordinary preview transaction and produces an independent CAD copy, checked by FreeCAD and the Formnaro kernel. Result checks still required; validity is not fidelity to the reference. The complete plan and FCStd source document are retained in metadata.freecadSource, permitting later rebuilds with changed parameters. Existing input names must be supplied again when rebuilding. FreeCAD Part history is retained; Sketcher constraints are retained when explicitly supplied; other Part operations retain a construction recipe and frozen shapes. Rebuild the plan to change dependent dimensions.',
    operations: {
      wire: 'points:[[worldX,worldY,worldZ],...] at least2 points, closed?:false; open/closed path for sweeps',
      sketch:
        'elements:[{type:line,start:[x,y],end:[x,y]}|{type:arc,start,mid,end}|{type:circle,center:[x,y],radius}], constraints?:[{type:Diameter|Radius|Distance|DistanceX|DistanceY|Horizontal|Vertical|Coincident|Parallel|Perpendicular|Equal|Angle|Block|PointOnObject|Tangent|Symmetric,args:[FreeCAD Sketcher numeric arguments]}],origin?,axis?. Real Sketcher solver rejects contradictory conditions. Geometry indices are zero-based here; element endpoint IDs follow Sketcher1/2/3. A single closed wire becomes a face. Other sketches return their exact wire geometry.',
      box: 'size:[x,y,z], origin?:[x,y,z] lower corner',
      cylinder: 'radius,height,origin?:base centre,axis?:[0,0,1]',
      cone: 'radius,radius2,height,origin?,axis?',
      sphere: 'radius,origin?',
      torus: 'radius:major,radius2:minor,origin?,axis?',
      polygon: 'points:[[worldX,worldY,worldZ],...] one closed planar face;3..2048 points',
      circle: 'radius,origin?,axis? closed planar face',
      extrude: 'source,vector:[dx,dy,dz]',
      revolve: 'source,origin?,axis,angle:degrees',
      loft: 'sources:[profileIds],solid?:true,ruled?:false; single outer wire per profile',
      sweep: 'source:profileId,path:wireId,solid?:true,frenet?:false',
      fuse: 'sources:[ids]',
      cut: 'source,tool',
      common: 'sources:[ids]',
      fillet: 'source,edges:[oneBasedMeasuredIndices],radius',
      chamfer: 'source,edges:[oneBasedMeasuredIndices],radius',
      shell: 'source,faces:[measuredOpeningFaceIndices],thickness:signedOffset,tolerance?:0.001',
      offset: 'source,distance,tolerance?:0.001',
      refine: 'source; removes splitters',
      repair: 'source,tolerance?:0.001; no automatic gap filling promise',
      solid: 'source:closedShell; mesh input is only a faceted shell until explicitly solidified',
      section: 'source,tool; returns intersection edges',
      transform: 'source,translation?,origin?,axis?,angle?; rotates then translates',
      inspect:
        'source; returns validity, bounds, volume and first256 measured edges/faces with total counts. It produces a report, not geometry.',
      distance: 'source,tool; exact BRep minimum distance and up to32 closest point pairs; report only',
    },
    analysis:
      'Read-only {engine:freecad,kind:inspect,options:{inputs:[{name:source,target:ROOT_ID}],plan:{version:1,steps:[{id:measure,op:inspect,source:source}],output:source}}} uses the same plans and returns geometry plus measurements without creating or applying a body. It also accepts open/invalid sources for diagnosis. Available in top-level analysis and local script/Python query. Choose report.collection and small pages for large topology reports.',
    rules:
      'All steps include unique id and op. output must reference closed valid material geometry, never an inspect/distance step. For exploration add inspect steps and choose a valid unchanged body as output; results appear in proposal.report.meshOperations[].conversion. Topology indices apply ONLY to the inspected shape within that plan; remeasure after edits. Supply checks for dimensions, solids and surfaceDeviation against the original as appropriate. Mesh conversion preserves facets; inspect measured sections and rebuild analytic features for a clean CAD model. No original is deleted, repaired or replaced automatically.',
  },
  python: {
    version: 1,
    command:
      '{op:"python",code,name?} runs real bundled Python locally in a disposable opaque Worker. Python is loaded only for an explicit Python preview. No host filesystem, Node, desktop bridge, credentials, network or package downloads. All native CAD/mesh effects use the same measured model tools, inherited locks and one Preview/Apply/Undo.',
    api: 'from formnaro import model, Model, frame. model.box(width,depth,height,origin=(x,y,z),name=...), model.cylinder(radius,height,origin=(x,y,z),normal=(0,0,1),hole=True), model.cone(radius,top_radius,height,...), model.polygon(points,height,plane=frame(...)), model.profile(elements,height,loops=...,variables=...), model.sketch(validatedSketch,plane=...), model.union(*parts,alias="result"), model.cut(body,*cutters,alias="result"), model.intersect(*parts,alias="result"), model.loft(*profiles,alias="result"), model.sweep(profile,path,alias="result"), model.get(observedId,path=[observedSourceIds]), model.duplicate(part,offset), model.offset_face(part,measuredFaceIndex,distance), model.shell(part,measuredOpeningFaces,thickness), model.drill(part,measuredReference,**options), model.finish(part,measuredStep). Part.move(offset), rotate(degrees), edit(**fields), hole(). Box origin is the lower local corner; round origin is base centre. Sketches extrude along frame normal. Optional alias on union/cut/intersect/loft/sweep is a unique 1–64 character name matching [A-Za-z][A-Za-z0-9_-]*. It is exported to the outer batch: alias="result" makes target "$result" usable in top-level result checks and later commands, including after Python. Group operations retain editable source geometry. Top-level await is supported. Commands queued on any Model automatically flush at successful end. await model.query(engine,kind,**options) and await model.snapshot() first flush pending commands and inspect the current draft. Use actual query results for topology IDs; The variable result is reserved for a JSON-compatible summary, never a Part object: use part=model.cut(...) and optionally result={"target":part.target}. print output is bounded. Exceptions/cancel/timeout discard all effects.',
    example:
      'from formnaro import model\np = model.box(60, 40, 6, origin=(-30,-20,0), name="Platte")\nh = [model.cylinder(2.5, 8, origin=(x,0,-1), hole=True) for x in (-20,20)]\npart = model.cut(p, *h, name="Platte mit Bohrungen")\nresult = {"holes": len(h)}',
    section:
      'SDK1.2: await model.section(sourceId, height, normal=(0,1,0), point=(0,-42,0), start=-45.6, fit_tolerance=0.02, name="Measured wall", alias="result") queries mesh/sectionContours locally and builds native editable sketches for ALL outer contours and holes. start is the world plane distance dot(unit_normal,xyz); omitted start uses the actual measured plane. If the combined profile exceeds128elements it uses separate retained native sketches and Boolean hole cutters; every individual loop must fit128elements or the helper rejects. No priority-based dropping of loops, holes, or fit-tolerance relaxation. Multiple material islands are retained and united; this may remain multiple solids, so check the required body count. It reconstructs one prismatic section only; determine heights/start planes and varying details with actual measurements. Use surface comparison to check the full draft; this helper alone does not reconstruct the entire source. model.sketch also accepts a unique alias for outer result checks.',
    frames:
      'frame(origin=(0,0,0), normal=(0,0,1), x_axis=(1,0,0)) returns a right-handed column-major matrix. Use NAMED arguments for normal and x_axis: the second positional argument is NORMAL, not the sketch X direction. Local sketch Y is normal cross x_axis, after orthogonalization. A +Y extrusion with world +X sketch X therefore has sketch Y along world -Z: for world XZ points (x,z) use local (x,-z). Example: model.polygon([(6,-8),(23,-8),(23,-27)],12,plane=frame(origin=(0,24,0),normal=(0,1,0),x_axis=(1,0,0))) extrudes the XZ triangle from world y24 to36. Do not write an ad hoc handedness-changing matrix or assume local sketch Y is world +Z. The existing native source frame and explicit measured matrices remain authoritative.',
    measuredPlacement:
      'SDK1.3: model.cylinder_between(diameter=8,start=(30,-1,18),end=(30,41,18),overrun=0.5,hole=True) creates one ordinary native cylinder along the explicit WORLD segment, extending by overrun at BOTH ends. Default overrun=0; endpoints must be at least0.01mm apart. Convert source/parent coordinates to world yourself using measured worldMatrix; no implicit source frame or inherited mirror/scale is assumed. Use actual material boundaries; a cylinder starting behind a wall cannot cut it. await part.resize([10,10,44],anchor="center") measures the current CAD source and preserves its local material-bounds midpoint transformed to its PARENT frame, including nested/mirrored/rotated/sheared sources. Sizes use the same edit axes/units as edit(size=...), excluding inherited scaling, not world AABB sizes. This does not infer an arbitrary feature axis. anchor="min" and existing edit(size=...) keep the existing lower-corner anchoring. Center resize needs the local Python worker / Client.preview_python and performs only existing native queries plus one normal update; source IDs, locks, revision and one Undo remain enforced. Verify diameter, centre and free corridor independently after changing bore size.',
    external:
      'The same package ai/python/formnaro works in CPython3.10+ without runtime dependencies. Client.context()/scene(), Model builders, Client.preview(model,revision=scene["revision"]), then explicit Client.apply(proposal). Client.preview_python(code) runs Python in the application Worker. Client.export("step") returns bytes. The local token is read internally; never print/copy connection descriptors. Older apps support ordinary Model commands but cannot run op:python.',
  },
  assemblyDisplay:
    'Use the separate local assembly method for workspace-only display changes: {action:state} reads loadSet (null means legacy full), loaded and total; {action:only|load,revision,ids:[root IDs]} restricts/adds full displays; {action:all,revision} requests all roots. These change no model data and no Undo step. Visibility stays independent and exports use their own visible/explicit scope. Omitted roots are selectable bounding frames. Format8 or later can store workspace5 loadSet. Ordinary .ocad projects keep inline geometry. Indexed .fnpack projects use project17 catalogues and demand-loaded geometry blocks; state geometryStorage/geometryResident/geometryBlocks/residentGeometryBlocks distinguish residency from display membership. Omitted scene objects expose catalogue bounds with geometryLoaded:false and no native measurement proof. Geometry operations load required root/source closures; full exports resolve all required material or abort. Saves retain unopened blocks. Never invent geometry references, file capabilities or source proof identities.',
  joints:
    'Use top-level op:joint create/move/remove/rebind/limits/clear commands. Geometry and joints may share one atomic preview; place a joint after creating its root bodies and use their $aliases in parentId/childId. Grouped source children are not rigid roots. Give a new joint an explicit id when moving it in the same batch. Collect simultaneous movement values under values:[{jointId,value}]. Fixed/revolute/prismatic root-body trees retain full affine datum frames and fixed bases. No closed chains. Limits and source locks reject atomically. app/joints {offset,limit<=50,includeFrames?} reads actual stable IDs and problems without geometry work. Joint preview returns only placements and bounded metadata, no worker unless explicit result checks are requested. Apply is one Undo. After a free-model edit changes the datum pose, rebind explicitly. Run app/jointCollision {leftId,rightId,values:[{jointId,value}]} as a separate top-level analyze request, outside geometry scripts. It is an explicit pose/volume-intersection test, never a continuous motion proof. CAD/mesh checks disclose their0.01mm tessellation target without a guaranteed max error.',
  projectParameters:
    'Use top-level homogeneous {op:"parameter",action:"put",data}, {op:"parameter",action:"selectVariant",variantId:null|ID}, {op:"parameter",action:"remove"} and final {op:"parameter",action:"update"}. Commands collect one definition/active variant and one explicit update computes every affected target at most once, with one Preview/Apply/Undo. Parameter commands cannot be mixed with geometry/drawing commands or executed inside geometry scripts. Read-only app/projectParameters options parameterOffset/Limit,bindingOffset/Limit,variantOffset/Limit return bounded current definitions/resolved values/variant summaries and freshness problems. app/projectParameterCatalog options {targets?:[{rootId,path}]} returns measured bindable field names/values/reasons without CAD work, at most8targets and200fields with explicit totals/truncation. Scripts can query these data but cannot alter parameter tables through a generic geometry tool. Native source locks and derived sketch formulas remain protected.',
  linkedContours:
    'Use one top-level op:contour command with create/update/rebind/unlink in its own preview; ids supports one collected update. Read app/contourLinks for stable IDs and freshness, and cad/linkedFaceCandidate to choose an exact face role. Linked profile points remain source-owned, free variables/height stay editable. Protected snapshots cannot be supplied through a generic tool; explicit rebind repairs exchanged or ambiguous geometry. Never persist a faceIndex or nearest-surface result.',
  technicalDrawings:
    'Read-only cad/drawingProjection query accepts {ids:[nativeRootId],view:"front"|"side"|"top"|"section",section?:{axis:0|1|2,offset}} on the current native draft and returns shared exact model-mm curves with measured IDs and source signatures. Native HLR and cuts run only on this explicit request, with normal revision and cancellation rules. Use top-level homogeneous op:drawing preview commands for persisted sheets and measured dimensions; drawing commands cannot be mixed with geometry commands or run inside a geometry script. Export sheets through drawing-svg/drawing-dxf/drawing-pdf with sheetId. Never fabricate curve IDs or cached projection data.',
  sketchExamples:
    'Query app/resources for sketchTemplates. Query app/sketchTemplate with {id:plate|slots|ring|rim} returns a fresh editable version2 profile from the same factory as the UI. Submit the returned sketch with the existing sketch command or mesh-create-source operation; it remains an ordinary validated Preview/Apply, with no automatic model or library write.',
  largeReduction:
    'Separate tool mesh-large-reduce, options:{method:large-v1,geometryDigest:from largeReduceCatalog,target:integer4..2000000,quality:integer0..100,preserveFeatures:boolean}. Up to2M triangles/1M vertices. Preserves original coordinates, protected faces, boundaries, components and existing defect signatures. Reports error estimate only, no global distance or self-intersection proof. Original retained, no automatic repair or solid claim.',
  curvedReduction:
    'The existing generic tool with engine mesh and operation.type mesh-reduce accepts explicit options.method curved-v1, maxDeviation default UI0.02mm, max150000triangles; selection/protection stay exact, independent closed-kernel volume change <=1 percent. Meshoptimizer estimate and bidirectional sampled distances, no global error guarantee; targets never forced. Sources/recipe retained in project/library10. planar-v1 remains separate and conservative.',
  curvedRemeshing:
    'mesh-remesh also accepts explicit method curved-isotropic-v1 with mode remesh and required featureAngle 1..90 degrees; max30000 input/output triangles, bidirectional full triangle-cover bound plus intersection and closed-body volume checks. Original protected/unselected triangles and feature/open edges stay exact. mesh-sculpt accepts optional refinement:{targetEdgeLength:1,iterations:2} (1..3 passes) or null, refining only the touched connected front-facing footprint before guarded deformation. No automatic repair; source, Preview/Apply and Undo remain authoritative.',
  modelComparison:
    'app/modelComparison with {leftId,rightId,maxSamples?:1..12000,alignCenters?:boolean} reads the current draft surfaces in a disposable bounded worker, including inside Python/JavaScript BEFORE Apply; returns both unsigned sample directions, counts, unknown regions, sampled maxima and worst measured locations (world source point and nearest target point). Alignment only affects the comparison view. Use world alignment for reconstruction. A top-level surfaceDeviation result check {kind:"surfaceDeviation",target:"$result",other:"ORIGINAL_ROOT_ID",expected:0.2,maxSamples:12000} independently compares the candidate with the unchanged original from the confirmed project at fixed 0.01mm/5degree CAD tessellation target. expected is the maximum allowed sampled deviation in mm, NOT a global guarantee. The original must remain unchanged; only completed root material bodies are supported for this check. Checks are pinned across correction attempts, as for dimensions.',
  meshSectionContours:
    'Read-only mesh/sectionContours with options {id:SOURCE_ROOT_ID,options:{normal:[0,1,0],planePoint:[0,-90,0],fitTolerance:0.02,includePoints:false,loopIndices?:[0,1],geometryDigest?:CURRENT_DIGEST}} returns complete ordered closed loops, nesting roles, line/arc/circle elements, fitErrorBound, the actual shifted measurement plane and a right-handed world frame. It cuts exactly the requested plane (plus disclosed numeric epsilon), without the rim search of featureCatalog. All loops are complete; reports never truncate their points/elements. Query fewer complete loops if the analysis report is too large. A validated version2 sketch is returned if selected loops include all their parents and fit within128elements; otherwise sketch:null with reason. includePoints:true adds the full ordered 2D polyline in that frame. fitTolerance 0..0.1mm bounds polyline-to-fitted-curve distances in this section only; no guarantee between sections. No repair, merging of gaps or mutation. Local Python can avoid copying coordinates through the AI: s=await model.query("mesh","sectionContours",id=source,options={"normal":[0,1,0],"planePoint":[0,-90,0]}); s["sketch"]["dimensions"]["height"]=6; p=model.sketch(s["sketch"],plane=s["frame"]). Inspect sketch is not None first. Its default height1mm is a placeholder. Choose construction frame/extrusion height deliberately; the measurement plane is not automatically a material boundary. For a compact measurement or a cut with an open or branched outline, repeat with summaryOnly:true and omit includePoints. This returns world centers, diameters and fit errors of closed circles, omitting invalid connected components. complete:false and rejectedComponents disclose gaps. An unknown role only proves a circle in this plane, not a hole or a sketch. Check several depths along the bore before modeling it. Compare the draft against the original. Measure opposite walls separately.',
  nativeOperations: [
    'sketchAttachment',
    'create',
    'form',
    'finish',
    'editFinish',
    'tool',
    'template',
    'svg',
    'plugin',
    'cadToMesh',
    'meshToCad',
    'importStep',
    'importStlHousing',
    'batch',
  ],
  nativeBatchCommands: ['modeling', 'editModeling', 'profileModeling'],
  nativeModeling: {
    commands:
      'Native batch commands: {op:"modeling",target,operation:{kind:"face-offset",faceIndex,offset}|{kind:"shell",faceIndices:[...],thickness},as?}; {op:"profileModeling",targets:[...],kind:"loft"|"sweep",path?,as?}. Scripts can pass these directly to api.run, or use {op:"tool",engine:"cad",operation:{kind:"batch",commands:[...]}}. These are batch commands, not standalone operation.kind names.',
    faceSelection:
      'Use cad/rayPick on the visible completed material root and read the measured one-based faceIndex. Indices are transient within the current geometry and revision; never invent them or reuse them after changing geometry or pose. Commands require unlocked visible native CAD roots, not meshes or nested sources. New face-offset/shell construction uses the input root world geometry and millimetres at creation.',
    limits:
      'face-offset: signed normal offset -1000..-0.01 or 0.01..1000mm, initially planar faces with suitable perpendicular neighbours or supported complete cylindrical walls. Unsupported adjacent transitions reject. shell: 1..8 distinct measured opening faces, positive inward thickness0.01..1000mm, one valid connected solid. Geometry must pass native checks; bounds alone are insufficient. These tools do not promise arbitrary imported-face editing.',
    profiles:
      'loft requires 2..8 distinct completed native sketch roots in intended order and different placements. sweep requires one native sketch root and path:{kind:"line",length:0.01..10000} or {kind:"arc",radius:0.01..10000,angle:1..180}. Initially profiles need one closed outer contour without holes. Sweep starts at the sketch origin along local +Z; its arc bends towards local +X in local XZ. Arc radius must exceed the entire profile radial bound. Native checks may reject other unsuitable profiles. Selected original sketches stay unchanged; the result owns independent retained sketch copies.',
    editing:
      '{op:"editModeling",target,operation,as?} edits an existing modeling root and must keep its existing kind. For face-offset/shell preserve the stored original faceIndex/faceIndices; they refer to the guarded retained construction source, not the finished result face map. Those original source geometry and pose cannot be silently changed. Edit values belong to the stored canonical construction frame; subsequent root scaling can change their world size. Loft/sweep retain independent editable profile sources. New native modeling content requires project/library11; older compatible projects retain their formats.',
    performance:
      'Construction and native validation run on explicit preview/edit, with reusable finished BRep geometry. No background solver, associative links or continuous contact analysis is introduced. Complex construction and first display meshing can still be expensive. The same revision, cancellation, locks, preview, explicit Apply and one Undo contracts apply; no external resources or provider permissions are added.',
  },
  nativeTools: [
    'previewAlign',
    'previewAnchor',
    'previewWorkplane',
    'previewPlace',
    'previewLayOnFace',
    'previewSplit',
    'previewExtract',
    'previewReferencePlacement',
    'previewDrill',
    'previewRebindDrills',
    'previewEditDrill',
    'previewDetachDrillPattern',
    'previewGroup',
    'previewEditSource',
    'previewSuppressSource',
    'previewDissolve',
  ],
  meshOperations: [
    'mesh-sketch-attachment',
    'mesh-create',
    'mesh-create-source',
    'mesh-replace-source',
    'mesh-from-data',
    'mesh-group',
    'mesh-split',
    'mesh-drill',
    'mesh-finish',
    'mesh-extract-bodies',
    'mesh-dissolve',
    'mesh-role',
    'mesh-repair',
    'mesh-simple-repair',
    'mesh-close-hole',
    'mesh-source-edit',
    'mesh-connectors',
    'mesh-reduce',
    'mesh-large-reduce',
    'mesh-remesh',
    'mesh-surgery',
    'mesh-smooth',
    'mesh-sculpt',
    'mesh-erase-fill',
    'mesh-make-solid',
    'mesh-hollow',
    'mesh-lid',
    'mesh-counterpart',
  ],
  queries: {
    freecad: ['inspect'],
    cad: [
      'partProperties',
      'bore',
      'linkedFaceCandidate',
      'drawingProjection',
      'faceSketch',
      'sketchOffset',
      'scene',
      'bounds',
      'rayPick',
      'minimumDistance',
      'referencePoints',
      'edges',
      'edgesInRectangle',
      'section',
      'svgProjection',
      'wallThickness',
      'collision',
    ],
    mesh: [
      'partProperties',
      'inspectSolid',
      'analyzeEdges',
      'toolsQuery',
      'selection',
      'inspect',
      'holeCatalog',
      'repairCatalog',
      'digest',
      'featureCatalog',
      'sectionContours',
      'radialClearance',
      'resultChecks',
    ],
    converter: ['analyze'],
    app: [
      'inspection',
      'joints',
      'jointCollision',
      'motionRange',
      'contourLinks',
      'projectParameters',
      'projectParameterCatalog',
      'resources',
      'textContours',
      'svgContours',
      'bounds',
      'technicalMesh',
      'modelComparison',
      'sketchTemplate',
    ],
  },
  partProperties:
    'cad/partProperties with {id} and mesh/partProperties with {id} query native or stored-triangle volumeMm3 and centerMm. Mesh requires a complete bounded intersection/body proof (up to 30000 triangles). These are volume centroids; mass requires an explicit homogeneous density in metadata.partProperties.material.densityGcm3, with massG = volumeMm3 * densityGcm3 / 1000. Never infer a material or density from a face color. Saved surface groups are geometry-bound; stale groups do not paint changed topology. Explosions are workspace-only display transforms; measurements and model exports retain assembly placement.',
  commonTools:
    'engine:"app" operations: {kind:"fit",target,options:{gap,axes:[0,1],kind:"insert"|"opening"},copy?}; {kind:"reference",target,source:[x,y,z],reference:{point,normal},offset?}; {kind:"floor",target,triangleIndex,point,ground?}; {kind:"magnet",target,reference:{point,normal}}; {kind:"ruler",origin:[x,y,z]|null,mode:"min"|"center"}. These are the same shared UI helpers. Fit scales along chosen object axes; it is not a true arbitrary-surface offset. Use measured world coordinates. floor refers to a real source mesh triangle. app/bounds queries use options {id,frame?}. UI selection/brush/lasso data can also be calculated locally from api.model and queried mesh selections.',
  converter:
    '{op:"tool",engine:"converter",operation:{kind:"convert",target,options?},as?} uses the existing local STL-to-CAD converter on this model part only, then imports an independently checked native CAD copy. Query converter/analyze with options {target,options?,edits?,commands?} to inspect/correct recognized regions; pass resulting region edits via conversion options.region_edits. Both analyze and convert require a closed manifold STL solid after any requested repair; they cannot bypass damaged/open topology by merely using surface regions or exact facets. options.repair defaults to true in the desktop converter: set repair:false explicitly to skip repair, which still rejects an open/nonmanifold input. A repair rejected for exceeding tolerance is not solved by skipping repair or silently increasing tolerance. Explain the measured rejection and preserve the original. For an already requested CAD reconstruction, continue by measuring original triangles/sections in Python or JavaScript and rebuilding CAD analytically with native tools or FreeCAD. Do not retry the same rejected conversion or loosen its budget. Ask for specific missing dimensions only after available measurement/reconstruction routes fail; a converter failure alone does not prove reconstruction impossible. PyMeshFix is optional; its absence does not prove it would repair the input within budget. The original is preserved. Units remain the current model millimeters. No external file path or converter executable can be chosen.',
  sketchConditions:
    'Profile version3 adds persistent constraints using stable element IDs and point refs, symbolic dimensional values and fixed numeric targets. Use the exact schema from context. Explicit native sketch or mesh-create-source preview solves atomically within 128elements/256conditions/80iterations/1s, retaining coordinate formulas. UI release solves use an isolated pure worker; native work begins only on Preview. Project/library15, existing API1. Constraint literal values appear as sketch.constraints.ID.value in the project parameter catalog.',
  sketchEditing:
    'cad/sketchOffset query with {sketch,loopId,distance} returns one native line/circle/arc contour; distance is signed outward mm and bounded to 0.001–1000mm. It is read-only and abortable. Split or vanished offsets reject. The UI stores independent editable profile elements from that result, with no ongoing link. Native sketch commands accept profile version2, including through mesh-create-source shape sketch. Direct formulas support sind/cosd in degrees only; no JavaScript.',
  faceSketch:
    'Read-only api.query({engine:"cad",kind:"faceSketch",options:{nodeId,faceIndex}}) copies one current measured planar native root face into {sketch,frame,faceIndex,elementCount,area}. Native lines, circles, circular arcs and holes are copied exactly as supported version2 elements; ellipses, splines, curved faces, ambiguous/open contours and limits reject rather than approximate. Maximum128 elements,64 loops,8000 faces. frame is a right-handed column-major world matrix with local sketch Z0 and outward +Z, including mirrored input. The draft is independent, with no persistent source link or model mutation. To create a body use {op:"sketch",sketch:result.sketch,frame:result.frame,as?} inside the existing preview batch. Within scripts, rayPick additionally returns an opaque faceToken bound to the observed root and geometry; pass options.faceToken to faceSketch after any geometry change. faceIndex remains numeric; a bare index is accepted only while its original root is unchanged. Never combine faceToken and faceIndex in one query. This geometry query is available through programTools scripts, not added to the separate bounded analysis-round whitelist.',
  resources:
    'Query app/resources for loaded fonts and enabled form-package manifests. Query app/textContours with {text,font?} or app/svgContours with {svg} to get locally computed original outline paths for mesh-create-source (shape:text/svg, paths, height and text/font as needed). Mesh scripts use the same source construction and saved recipes as UI. No installed fonts or form packages are read from arbitrary paths.',
  dataShapes:
    'api.model() returns the project with nodes:[root,...]. objects is an alias for the same raw root array; this is not the flattened prepared scene. Each root has id,kind,name,transform and either native recipe/BRep/children or mesh:{verts,triangles}. Query cad/scene for flattened scene.objects with prepared measurements and native source paths. Mesh inspectSolid options:{id} (target and nodeId are accepted aliases) returns {ok:true,closed:true,volume,geometryDigest,triangles} only after real kernel proof; a failed proof throws. Other raw mesh topology diagnostics use mesh/inspect. Never infer a solid from bounds alone.',
  queryExamples: [
    { engine: 'mesh', kind: 'hollowCatalog', options: { id: 'CURRENT_ROOT_ID' } },
    { engine: 'mesh', kind: 'toolsQuery', options: { kind: 'hollowCatalog', id: 'CURRENT_ROOT_ID' } },
    {
      engine: 'mesh',
      kind: 'selection',
      options: { id: 'CURRENT_ROOT_ID', options: { mode: 'surface', triangleIndex: 0, angleDegrees: 30 } },
    },
    { engine: 'mesh', kind: 'inspectSolid', options: { id: 'CURRENT_ROOT_ID' } },
    { engine: 'app', kind: 'bounds', options: { id: 'CURRENT_ROOT_ID' } },
  ],
  toolTargets:
    'Generic mesh operations use id; target is an accepted equivalent for a single root. ids remains the explicit multi-root list. Query any named meshCatalog directly using kind:catalogName or through kind:toolsQuery/options.kind. The one existing method for each meshOptions tool is supplied when omitted, matching the UI; caller-supplied methods are still validated. Digests, ring/edge/triangle identifiers and physical parameters must still come from actual measurements and the user task.',
  meshCatalogs: [
    'radialClearance',
    'featureCatalog',
    'sectionContours',
    'lidCatalog',
    'reduceCatalog',
    'largeReduceCatalog',
    'remeshCatalog',
    'surgeryCatalog',
    'smoothCatalog',
    'sculptCatalog',
    'eraseFillCatalog',
    'makeSolidCatalog',
    'hollowCatalog',
    'autoRepair',
    'inspect',
    'section',
    'svg',
    'colors',
  ],
  meshOptions: {
    'mesh-simple-repair': {
      method: 'simple-v1',
      geometryDigest: 'from repairCatalog',
      removeDegenerate: true,
      removeDuplicates: true,
      orient: true,
      smallTriangleLimit: 0,
      removeComponents: [],
    },
    'mesh-close-hole': { method: 'planar-cap-v1', geometryDigest: 'from holeCatalog', ringId: 'observed ring ID' },
    'mesh-reduce': {
      method: 'planar-v1',
      geometryDigest: 'from reduceCatalog',
      scope: 'all or selection',
      triangleIds: [],
      targetMode: 'percent or count',
      target: 50,
      maxDeviation: 0.1,
    },
    'mesh-surgery': {
      method: 'local-surgery-v1',
      action: 'fill',
      geometryDigest: 'from surgeryCatalog',
      ringId: 'explicit observed ring ID',
      maxReach: 10,
      curvature: 1,
    },
    'mesh-remesh': {
      method: 'planar-isotropic-v1',
      mode: 'subdivide or remesh',
      geometryDigest: 'from remeshCatalog',
      scope: 'all or selection',
      triangleIds: [],
      targetEdgeLength: 2,
      iterations: 1,
      maxDeviation: 0.1,
    },
    'mesh-sculpt': {
      method: 'bounded-brush-v1',
      geometryDigest: 'from sculptCatalog',
      triangleIds: null,
      maxDeviation: 1,
      symmetry: null,
      refinement: null,
      strokes: [
        { tool: 'inflate', radius: 5, strength: 0.3, points: [[0, 0, 0]], normal: [0, 0, 1], delta: [0, 0, 0] },
      ],
    },
    'mesh-smooth': {
      method: 'bounded-laplacian-v1',
      geometryDigest: 'from smoothCatalog',
      triangleIds: ['actual selected face IDs'],
      strength: 0.3,
      iterations: 3,
      maxDeviation: 0.1,
      featureAngle: 30,
    },
    'mesh-erase-fill': {
      method: 'planar-replace-v1',
      geometryDigest: 'from eraseFillCatalog',
      triangleIds: ['actual selected face IDs'],
    },
    'mesh-make-solid': {
      method: 'voxel-wrap-v1',
      geometryDigest: 'from makeSolidCatalog',
      resolution: 1,
      closingRadius: 0,
      offset: 0,
    },
    'mesh-hollow': {
      method: 'signed-distance-shell-v1',
      geometryDigest: 'from hollowCatalog',
      wallThickness: 2,
      resolution: 0.5,
      drains: [],
    },
  },
  usage:
    'All existing geometry worker operations are available through {op:"tool",engine:"cad"|"mesh",operation:{...},as?}. They use the same options, geometry validators, numerical limits and retained sources as the corresponding UI tools. This is not a separate reduced AI tool list. Read query results before choosing topology IDs or digests. Resolve $aliases in target/id/ids fields. New independent copies may omit id/resultId; the application supplies fresh IDs. Explicit conversions are now available when requested; do not silently convert or repair unrelated parts.',
  scripts:
    '{op:"script",code,name?} runs JavaScript locally in an opaque sandbox Worker. Code is an async function body with api. await api.model() returns only the current model snapshot. await api.query({engine,kind,options}) reads current draft geometry. await api.run(command) executes any documented command/tool on that draft and returns aliases, report and changed IDs. Calls are serialized. You can calculate contours, fit dimensions, select triangles, iterate and combine tools, or generate new mesh data with mesh-from-data. Return a JSON-compatible calculation summary. No code is run in the renderer or Electron main process. No filesystem, network, credentials, system commands, package installation or arbitrary desktop IPC is provided. Everything remains one transient preview; errors/cancel discard it and Apply creates one Undo.',
  newMesh:
    '{op:"tool",engine:"mesh",operation:{type:"mesh-from-data",mesh:{verts:[x,y,z,...],triangles:[i,j,k,...]},name?,color?,transform?},as?} creates a new independently kernel-checked closed material mesh. Existing parts cannot be replaced by raw data; use existing source-preserving tools. Model data and calculations remain local unless included in normal AI messages.',
  boundary:
    'The scope is the current Formnaro model and its geometry tools. Loading arbitrary paths, reading program source, provider settings, clipboard or unrelated files is unavailable. Code execution is local; the connected AI provider still receives the normal explicitly sent prompt, context, scene and attachments.',
  modules:
    'A script may supply modules:{name:ES-module-source} and load them locally with await api.importTool(name). Alternatively await api.importTool(name, sourceText) adds a tool module dynamically. This imports source text already supplied inside the program, not a filesystem path or remote URL. Imported tools execute inside the same opaque Worker, with the same CSP and model-only capability boundary. Modules can export functions/classes and use globalThis.formnaro for the same model API. Their transitive imports cannot access external network or files. Imported module results and generated geometry use the same preview, cancellation and validation pipeline.',
};
AI_PROGRAM_TOOLS.queries.workspace = ['files', 'tools'];
const fail = (message) => {
  throw Object.assign(Error(message), { code: 'AI_PROGRAM' });
};
export function validateProgramCommand(c) {
  if (!c || Object.getPrototypeOf(c) !== Object.prototype) fail('Ungültiger Programmauftrag.');
  const allowed =
    c.op === 'tool'
      ? ['op', 'engine', 'operation', 'as']
      : c.op === 'script'
        ? ['op', 'code', 'name', 'modules']
        : c.op === 'python'
          ? ['op', 'code', 'name']
          : [];
  if (!allowed.length || Object.keys(c).some((k) => !allowed.includes(k)))
    fail('Unbekannte Felder im Programmauftrag.');
  if (c.as !== undefined && (typeof c.as !== 'string' || !new RegExp(alias.pattern).test(c.as)))
    fail('Ungültiger Ergebnisalias.');
  if (c.op === 'tool') {
    if (
      !['cad', 'mesh', 'converter', 'app', 'freecad'].includes(c.engine) ||
      !c.operation ||
      Object.getPrototypeOf(c.operation) !== Object.prototype ||
      typeof c.operation[c.engine === 'mesh' ? 'type' : 'kind'] !== 'string'
    )
      fail('Ein vorhandenes Modellierwerkzeug wählen.');
    if (
      c.engine === 'cad' &&
      [
        'projectParameters',
        'drawings',
        'associativeUpdate',
        'contourMetadata',
        'drawingProposal',
        'drawingRefreshProof',
      ].includes(c.operation.kind)
    )
      fail('Projektparameter, Konturverknüpfungen und Zeichnungsblätter benötigen ihre eigene homogene Vorschau.');
  } else {
    if (
      typeof c.code !== 'string' ||
      !c.code.trim() ||
      c.code.length > 100000 ||
      (c.name !== undefined && (typeof c.name !== 'string' || c.name.length > 200))
    )
      fail('Ungültige lokale Berechnung.');
    if (
      c.modules !== undefined &&
      (!c.modules ||
        Object.getPrototypeOf(c.modules) !== Object.prototype ||
        Object.keys(c.modules).length > 32 ||
        Object.entries(c.modules).some(
          ([k, v]) => !k || k.length > 200 || typeof v !== 'string' || v.length > 1000000,
        ) ||
        JSON.stringify(c.modules).length > 4000000)
    )
      fail('Ungültige interne Werkzeugmodule.');
  }
  return structuredClone(c);
}
export function resolveProgramAliases(value, aliases, key = '') {
  if (
    typeof value === 'string' &&
    ['target', 'targets', 'rootId', 'id', 'ids', 'nodeId', 'leftId', 'rightId', 'referenceTarget'].includes(key) &&
    value.startsWith('$')
  ) {
    const result = aliases[value.slice(1)];
    if (result === undefined) fail('Unbekannter Ergebnisalias ' + value + '.');
    return structuredClone(result);
  }
  if (Array.isArray(value)) return value.map((v) => resolveProgramAliases(v, aliases, key));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveProgramAliases(v, aliases, k)]));
  return value;
}
