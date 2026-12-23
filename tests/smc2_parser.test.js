import { describe, expect, it } from "vitest";
import {
  decodeDotNetArgb,
  inspectOuterZip,
  parseAxisLimitsXml,
  parseCustomMechanicsXml,
  parseModelDataXml,
  parseSmc2Entries,
  parseSoapPrimitiveXml
} from "../src/smc2_parser.js";

const enc = (s) => new TextEncoder().encode(s);

describe("smc2_parser", () => {
  it("classifies direct .smc2 vs single/multi outer .zip bundles", () => {
    expect(inspectOuterZip({ "proj/root.oem": new Uint8Array() }).kind).toBe("smc2");
    expect(inspectOuterZip({ "bundle/a.smc2": new Uint8Array() })).toEqual({
      kind: "zip_single",
      smc2Names: ["bundle/a.smc2"]
    });
    expect(inspectOuterZip({
      "bundle/ch2.smc2": new Uint8Array(),
      "bundle/ch3.smc2": new Uint8Array()
    })).toEqual({
      kind: "zip_multi",
      smc2Names: ["bundle/ch2.smc2", "bundle/ch3.smc2"]
    });
    expect(inspectOuterZip({ "readme.txt": new Uint8Array() }).kind).toBe("empty");
  });

  it("decodes packed 32-bit unsigned .NET ARGB color values", () => {
    // 4279642045 = 0xFF1627BD -> R=0x16 (22), G=0x27 (39), B=0xBD (189), A=255
    const c = decodeDotNetArgb("4279642045");
    expect(c.r).toBeCloseTo(22 / 255, 5);
    expect(c.g).toBeCloseTo(39 / 255, 5);
    expect(c.b).toBeCloseTo(189 / 255, 5);
    expect(c.opacity).toBeCloseTo(1, 5);
  });

  it("parses nested <ModelData> with DependingData, MechanicalData, and RotateAxis", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <ModelData>
        <DependingData>
          <LocalPosition>0 -1000 200 -90 90 90</LocalPosition>
          <VariableList>
            <Variable>
              <VariableName>MC_AxisX</VariableName>
              <ValueType>_sAXIS_REF</ValueType>
              <IsRotate>false</IsRotate>
            </Variable>
            <Variable>
              <VariableName>MC_AxisR</VariableName>
              <ValueType>_sAXIS_REF</ValueType>
              <IsRotate>true</IsRotate>
            </Variable>
          </VariableList>
        </DependingData>
        <MechanicalData>
          <MechaType>XYZUpwardRotation</MechaType>
          <FileVersion>1.40.0.0</FileVersion>
          <MoveDirection>
            <Value><Key>X Stage</Key><SelectedArrowType>0</SelectedArrowType></Value>
            <Value><Key>Z Stage</Key><SelectedArrowType>5</SelectedArrowType></Value>
          </MoveDirection>
          <RotateAxis>
            <Axis>
              <Key>Rotate Axis</Key>
              <Value><X>120.5</X><Y>30</Y><Z>250</Z></Value>
            </Axis>
          </RotateAxis>
          <PropertyList>
            <Property><Description>Rotate Axis:Rotate Direction</Description><Value>Cw</Value></Property>
          </PropertyList>
        </MechanicalData>
      </ModelData>`;

    const md = parseModelDataXml(enc(xml));
    expect(md.mecha_type).toBe("XYZUpwardRotation");
    expect(md.local_position).toBe("0 -1000 200 -90 90 90");
    expect(md.variables).toHaveLength(2);
    expect(md.variables[1].is_rotate).toBe(true);
    expect(md.move_directions[1].direction).toEqual([0, 0, -1]);
    expect(md.rotate_axes[0]).toMatchObject({ X: 120.5, Y: 30, Z: 250 });
    expect(md.properties["Rotate Axis:Rotate Direction"]).toBe("Cw");
  });

  it("parses AppMgr3D Box and CadData SOAP XML with Transform3D and inline OBJ", () => {
    const boxXml = `
      <SOAP-ENV:Envelope><SOAP-ENV:Body>
        <a1:Box id="ref-1">
          <Offset href="#ref-5"/>
          <Visible>true</Visible>
          <DX>150</DX><DY>100</DY><DZ>140</DZ>
          <Color><value>4279637949</value></Color>
        </a1:Box>
        <a3:Transform3D id="ref-5">
          <Offset><X>184</X><Y>-174</Y><Z>0</Z></Offset>
          <XAxis><X>1</X><Y>0</Y><Z>0</Z></XAxis>
          <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
        </a3:Transform3D>
      </SOAP-ENV:Body></SOAP-ENV:Envelope>`;

    const box = parseSoapPrimitiveXml(enc(boxXml), "Box");
    expect(box.width).toBe(150);
    expect(box.depth).toBe(100);
    expect(box.height).toBe(140);
    expect(box.offsetTransform.offset).toEqual([184, -174, 0]);
    expect(box.argb.b).toBeCloseTo(189 / 255, 5);

    const cadXml = `
      <SOAP-ENV:Envelope><SOAP-ENV:Body>
        <a1:CadData id="ref-1">
          <Offset href="#ref-4"/>
          <Visible>true</Visible>
          <WavefrontData id="ref-8">v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n</WavefrontData>
          <MaterialData id="ref-9">newmtl M1\nKd 0.5 0.5 0.5\n</MaterialData>
          <ExtendedPolygonData id="ref-10">py 0/0/0</ExtendedPolygonData>
          <DrawTransform href="#ref-11"/>
        </a1:CadData>
        <a3:Transform3D id="ref-4">
          <Offset><X>10</X><Y>20</Y><Z>30</Z></Offset>
          <XAxis><X>1</X><Y>0</Y><Z>0</Z></XAxis>
          <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
        </a3:Transform3D>
        <a3:Transform3D id="ref-11">
          <Offset><X>0</X><Y>0</Y><Z>0</Z></Offset>
          <XAxis><X>1</X><Y>0</Y><Z>0</Z></XAxis>
          <YAxis><X>0</X><Y>0</Y><Z>-1</Z></YAxis>
        </a3:Transform3D>
      </SOAP-ENV:Body></SOAP-ENV:Envelope>`;

    const cad = parseSoapPrimitiveXml(enc(cadXml), "CadData");
    expect(cad.objBytes).not.toBeNull();
    expect(cad.mtlBytes).not.toBeNull();
    expect(cad.offsetTransform.offset).toEqual([10, 20, 30]);
    expect(cad.drawTransform.yAxis).toEqual([0, 0, -1]);
  });

  it("ignores orphaned CAD folders when parsing .smc2 entries", () => {
    const oem = `<Root>
      <Entity type="PhrEquipmentObject" subtype="PhrEquipmentObjectCad" name="Stage1" id="active-id-1" comment="XYStage,True"/>
      <Entity type="AppMgr3D" subtype="ShapeScript" name="Script1" id="sc-1"/>
    </Root>`;
    const entries = {
      "sol/project.oem": enc(oem),
      "sol/CAD/active-id-1/Base.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"),
      "sol/CAD/orphan-id-2/Base.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
    };
    const res = parseSmc2Entries(entries, "synthetic.smc2");
    expect(res.models).toHaveLength(1);
    expect(res.models[0].cadObjs).toHaveLength(1);
    expect(res.models[0].cadObjs[0].norm).toContain("active-id-1");
    expect(res.shapeScripts).toBe(1);
  });

  it("parses CustomMechanics entities with .FileDetails meshes and clean ItemKey names", () => {
    const oem = `<Root>
      <Entity type="CustomMechanics" subtype="Mechanics" name="Custom Mechanics0" id="cm-guid-1"/>
    </Root>`;
    const cmXml = `<SOAP-ENV:Envelope><SOAP-ENV:Body>
      <a1:CustomMechanics id="ref-1">
        <Offset href="#ref-4"/>
        <Visible>true</Visible>
        <CustomMechanicsItem0 href="#ref-7"/>
        <CustomMechanicsItem1 href="#ref-8"/>
      </a1:CustomMechanics>
      <a3:Transform3D id="ref-4">
        <Offset><X>0</X><Y>0</Y><Z>150</Z></Offset>
        <XAxis><X>1</X><Y>0</Y><Z>0</Z></XAxis>
        <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
      </a3:Transform3D>
      <a1:CustomMechanicsItem id="ref-7">
        <WavefrontFileName>abc12345.obj</WavefrontFileName>
        <ItemKey>Base.STEP</ItemKey>
      </a1:CustomMechanicsItem>
      <a1:CustomMechanicsItem id="ref-8">
        <WavefrontFileName>def67890.obj</WavefrontFileName>
        <ItemKey>Slider.stp</ItemKey>
      </a1:CustomMechanicsItem>
    </SOAP-ENV:Body></SOAP-ENV:Envelope>`;

    const entries = {
      "sol/project.oem": enc(oem),
      "sol/cm-guid-1.xml": enc(cmXml),
      "sol/cm-guid-1.FileDetails/abc12345.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"),
      "sol/cm-guid-1.FileDetails/abc12345.mtl": enc("newmtl M1\nKd 0.4 0.5 0.6\n"),
      "sol/cm-guid-1.FileDetails/abc12345.hulobj": new Uint8Array([0x0a, 0x00]),
      "sol/cm-guid-1.FileDetails/def67890.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
    };

    const res = parseSmc2Entries(entries, "custom_mech.smc2");
    expect(res.models).toHaveLength(1);
    const model = res.models[0];
    expect(model.name).toBe("Custom Mechanics0");
    expect(model.md.mecha_type).toBe("CustomMechanics");
    expect(model.cadObjs).toHaveLength(2);
    expect(model.visible).toBe(true);
    expect(model.offsetTransform.offset).toEqual([0, 0, 150]);
    expect(model.partNamesByFile.get("abc12345.obj")).toBe("Base");
    expect(model.partNamesByFile.get("def67890.obj")).toBe("Slider");
    expect(res.hasHulobj).toBe(true);
    expect(res.cadMtlFiles.size).toBe(1);
  });

  it("parses CustomMechanics motion axes, PartsOffset, RotateCenterPosition, and shared StartIoName", () => {
    const oem = `<Root>
      <Entity type="CustomMechanics" subtype="Mechanics" name="GripperCM" id="cm-motion-1"/>
    </Root>`;
    const cmXml = `<SOAP-ENV:Envelope><SOAP-ENV:Body>
      <a1:CustomMechanics id="ref-1">
        <Offset href="#ref-4"/>
        <Visible>true</Visible>
        <CustomMechanicsItemCount>4</CustomMechanicsItemCount>
        <CustomMechanicsItem0 href="#ref-7"/>
        <CustomMechanicsItem1 href="#ref-8"/>
        <CustomMechanicsItem2 href="#ref-9"/>
        <CustomMechanicsItem3 href="#ref-10"/>
        <MechanicsJointItemCount>2</MechanicsJointItemCount>
        <MovableMotionPartCount>3</MovableMotionPartCount>
        <MovableMotionPart0 href="#ref-20"/>
        <MovableMotionPart0_Item0 href="#ref-21"/>
        <MovableMotionPart0_Item1 href="#ref-22"/>
        <MovableMotionPart1 href="#ref-23"/>
        <MovableMotionPart1_Item0 href="#ref-24"/>
        <MovableMotionPart1_Item1 href="#ref-25"/>
        <MovableMotionPart2 href="#ref-26"/>
        <MovableMotionPart2_Item0 href="#ref-27"/>
        <MovableMotionPart2_Item1 href="#ref-28"/>
      </a1:CustomMechanics>
      <a3:Transform3D id="ref-4">
        <Offset><X>0</X><Y>0</Y><Z>100</Z></Offset>
        <XAxis><X>1</X><Y>0</Y><Z>0</Z></XAxis>
        <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
      </a3:Transform3D>
      <a1:CustomMechanicsItem id="ref-7">
        <WavefrontFileName>part0.obj</WavefrontFileName>
        <PartsOffset href="#ref-5"/>
        <ItemKey id="k0">Jaw1.STEP</ItemKey>
      </a1:CustomMechanicsItem>
      <a3:Transform3D id="ref-5">
        <Offset><X>-10</X><Y>20</Y><Z>0</Z></Offset>
        <XAxis><X>1</X><Y>0</Y><Z>0</Z></XAxis>
        <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
      </a3:Transform3D>
      <a1:CustomMechanicsItem id="ref-8">
        <WavefrontFileName>part1.obj</WavefrontFileName>
        <ItemKey id="k1">Jaw2.STEP</ItemKey>
      </a1:CustomMechanicsItem>
      <a1:CustomMechanicsItem id="ref-9">
        <WavefrontFileName>part2.obj</WavefrontFileName>
        <ItemKey id="k2">Rotary.STEP</ItemKey>
      </a1:CustomMechanicsItem>
      <a1:CustomMechanicsItem id="ref-10">
        <WavefrontFileName>part3.obj</WavefrontFileName>
        <ItemKey id="k3">Base.STEP</ItemKey>
      </a1:CustomMechanicsItem>

      <MechanicsMovableMotionPart id="ref-20">
        <ItemKey href="#k0"/>
        <StartIoName id="s_grip">Grip_Start</StartIoName>
        <CurrentLinearPositionIoName>Jaw1_Pos</CurrentLinearPositionIoName>
      </MechanicsMovableMotionPart>
      <MechanicsMovableMotionPartItem id="ref-21"><LinearPosition>0</LinearPosition></MechanicsMovableMotionPartItem>
      <MechanicsMovableMotionPartItem id="ref-22"><LinearPosition>12</LinearPosition></MechanicsMovableMotionPartItem>

      <MechanicsMovableMotionPart id="ref-23">
        <ItemKey href="#k1"/>
        <StartIoName href="#s_grip"/>
        <CurrentLinearPositionIoName>Jaw2_Pos</CurrentLinearPositionIoName>
      </MechanicsMovableMotionPart>
      <MechanicsMovableMotionPartItem id="ref-24"><LinearPosition>0</LinearPosition></MechanicsMovableMotionPartItem>
      <MechanicsMovableMotionPartItem id="ref-25"><LinearPosition>12</LinearPosition></MechanicsMovableMotionPartItem>

      <MechanicsMovableMotionPart id="ref-26">
        <ItemKey href="#k2"/>
        <StartIoName>Rot_Start</StartIoName>
        <CurrentRotatePositionIoName>Rotary_Pos</CurrentRotatePositionIoName>
      </MechanicsMovableMotionPart>
      <MechanicsMovableMotionPartItem id="ref-27"><RotationPosition>-90</RotationPosition></MechanicsMovableMotionPartItem>
      <MechanicsMovableMotionPartItem id="ref-28"><RotationPosition>90</RotationPosition></MechanicsMovableMotionPartItem>

      <MechanicsMovableDirectionModel id="ref-30">
        <ItemKey href="#k0"/>
        <MechanicsType>LinearAxis</MechanicsType>
        <DirectionVector><X>0</X><Y>0</Y><Z>1</Z></DirectionVector>
      </MechanicsMovableDirectionModel>
      <MechanicsMovableDirectionModel id="ref-31">
        <ItemKey href="#k1"/>
        <MechanicsType>LinearAxis</MechanicsType>
        <DirectionVector><X>0</X><Y>0</Y><Z>-1</Z></DirectionVector>
      </MechanicsMovableDirectionModel>
      <MechanicsMovableDirectionModel id="ref-32">
        <ItemKey href="#k2"/>
        <MechanicsType>RotationAxis</MechanicsType>
        <DirectionVector><X>1</X><Y>0</Y><Z>0</Z></DirectionVector>
        <RotateCenterPosition href="#ref-33"/>
      </MechanicsMovableDirectionModel>
      <a3:Transform3D id="ref-33">
        <Offset><X>5</X><Y>-10</Y><Z>15</Z></Offset>
        <XAxis><X>0</X><Y>0</Y><Z>-1</Z></XAxis>
        <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
      </a3:Transform3D>
    </SOAP-ENV:Body></SOAP-ENV:Envelope>`;

    const entries = {
      "sol/project.oem": enc(oem),
      "sol/cm-motion-1.xml": enc(cmXml),
      "sol/cm-motion-1.FileDetails/part0.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"),
      "sol/cm-motion-1.FileDetails/part1.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"),
      "sol/cm-motion-1.FileDetails/part2.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"),
      "sol/cm-motion-1.FileDetails/part3.obj": enc("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
    };

    const res = parseSmc2Entries(entries, "cm_motion.smc2");
    const m = res.models[0];
    expect(m.jointCount).toBe(2);
    expect(m.partOffsetsByFile.get("part0.obj").offset).toEqual([-10, 20, 0]);
    expect(m.customMotionAxes).toHaveLength(3);

    const jaw1 = m.customMotionAxes.find((a) => a.cleanName === "Jaw1");
    const jaw2 = m.customMotionAxes.find((a) => a.cleanName === "Jaw2");
    const rot = m.customMotionAxes.find((a) => a.cleanName === "Rotary");

    expect(jaw1).toMatchObject({ type: "linear", min: 0, max: 12, startIoName: "Grip_Start", dir: [0, 0, 1] });
    expect(jaw2).toMatchObject({ type: "linear", min: 0, max: 12, startIoName: "Grip_Start", dir: [0, 0, -1] });
    expect(rot.type).toBe("rotate");
    expect(rot.min).toBe(-90);
    expect(rot.max).toBe(90);
    expect(rot.pivot).toEqual([5, -10, 15]);
    // Axis is ZAxis = XAxis x YAxis of RotateCenterPosition: (0,0,-1) x (0,1,0) = (1,0,0)
    expect(rot.pivotRelativeToBboxCenter).toBe(true);
    expect(rot.rotAxis[0]).toBeCloseTo(1, 5);
    expect(rot.rotAxis[1]).toBeCloseTo(0, 5);
    expect(rot.rotAxis[2]).toBeCloseTo(0, 5);
  });

  it("parses MechanicsJointItem Hinge constraints into hingeJoints", () => {
    const xml = `<?xml version="1.0"?>
    <SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:a1="urn:cm" xmlns:a3="urn:t"><SOAP-ENV:Body>
      <a1:CustomMechanics id="ref-1">
        <MechanicsJointItemCount>2</MechanicsJointItemCount>
        <MechanicsJointItem0 href="#ref-15"/>
        <MechanicsJointItem1 href="#ref-16"/>
      </a1:CustomMechanics>
      <a1:MechanicsJointItem id="ref-15">
        <Target1_SelectedParts href="#k1"/>
        <Target2_SelectedParts href="#k2"/>
        <JointSettingModel href="#ref-57"/>
      </a1:MechanicsJointItem>
      <a1:MechanicsJointItem id="ref-16">
        <Target1_SelectedParts href="#k1"/>
        <Target2_SelectedParts href="#k2"/>
        <JointSettingModel href="#ref-58"/>
      </a1:MechanicsJointItem>
      <ItemKey id="k1">Arm.STEP</ItemKey>
      <ItemKey id="k2">Finger.stp</ItemKey>
      <a1:JointSettingModel id="ref-57">
        <JointType>Hinge</JointType>
        <JointPoint href="#ref-74"/>
        <MaximumAngle>50</MaximumAngle>
        <MinimumAngle>-40</MinimumAngle>
      </a1:JointSettingModel>
      <a1:JointSettingModel id="ref-58">
        <JointType>Fixed</JointType>
        <JointPoint href="#ref-74"/>
      </a1:JointSettingModel>
      <a7:DxTransform id="ref-74">
        <Offset><X>93</X><Y>-31</Y><Z>0</Z></Offset>
        <XAxis><X>0</X><Y>0</Y><Z>1</Z></XAxis>
        <YAxis><X>0</X><Y>1</Y><Z>0</Z></YAxis>
      </a7:DxTransform>
    </SOAP-ENV:Body></SOAP-ENV:Envelope>`;
    const cm = parseCustomMechanicsXml(enc(xml));
    expect(cm.hingeJoints).toHaveLength(1);
    const h = cm.hingeJoints[0];
    expect(h.target1).toBe("Arm");
    expect(h.target2).toBe("Finger");
    expect(h.point).toEqual([93, -31, 0]);
    expect(h.minAngle).toBe(-40);
    expect(h.maxAngle).toBe(50);
    // (0,0,1) x (0,1,0) = (-1,0,0)
    expect(h.axis[0]).toBeCloseTo(-1, 5);
    expect(h.axis[1]).toBeCloseTo(0, 5);
    expect(h.axis[2]).toBeCloseTo(0, 5);
    expect(cm.parentChildJoints).toEqual([
      { parent: "Arm", child: "Finger", jointType: "Fixed" }
    ]);
  });

  it("parses ParentChild joints and AxisSettingEntity software limits", () => {
    const oem = `<?xml version="1.0"?>
    <sysmac><Entity type="AxisSettingEntity" id="ax-1" name="MC_AxisY" /></sysmac>`;
    const axXml = `<?xml version="1.0"?>
    <Axis>
      <NexAxisSoftwareLimitMode><CurrentValue>NexAxisValidForFeedbackValueImmediateStop</CurrentValue><IsEnabled>true</IsEnabled></NexAxisSoftwareLimitMode>
      <NexAxisNegativeSoftwareLimit><CurrentValue>-19</CurrentValue><IsEnabled>true</IsEnabled></NexAxisNegativeSoftwareLimit>
      <NexAxisPositiveSoftwareLimit><CurrentValue>295</CurrentValue><IsEnabled>true</IsEnabled></NexAxisPositiveSoftwareLimit>
    </Axis>`;
    const disabledAxXml = `<?xml version="1.0"?>
    <Axis>
      <NexAxisSoftwareLimitMode><CurrentValue>NexAxisInvalid</CurrentValue><IsEnabled>true</IsEnabled></NexAxisSoftwareLimitMode>
      <NexAxisNegativeSoftwareLimit><CurrentValue>-19</CurrentValue><IsEnabled>true</IsEnabled></NexAxisNegativeSoftwareLimit>
      <NexAxisPositiveSoftwareLimit><CurrentValue>295</CurrentValue><IsEnabled>true</IsEnabled></NexAxisPositiveSoftwareLimit>
    </Axis>`;

    expect(parseAxisLimitsXml(enc(axXml))).toEqual({ min: -19, max: 295 });
    expect(parseAxisLimitsXml(enc(disabledAxXml))).toBeNull();

    const parsed = parseSmc2Entries({
      "proj/root.oem": enc(oem),
      "proj/ax-1.xml": enc(axXml)
    });
    expect(parsed.axisLimits).toEqual({ mc_axisy: { min: -19, max: 295 } });
  });
});
