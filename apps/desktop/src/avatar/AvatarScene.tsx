import { Canvas, useFrame, useLoader } from "@react-three/fiber";
import {
  VRMLoaderPlugin,
  VRMUtils,
  type VRM,
  type VRMHumanBoneName,
} from "@pixiv/three-vrm";
import { Suspense, useEffect, useMemo, useRef } from "react";
import {
  AnimationClip,
  AnimationMixer,
  Euler,
  Group,
  Quaternion,
  QuaternionKeyframeTrack,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AvatarState } from "./state";

// Shared horizontal placement keeps the character and ground ring aligned.
const CHARACTER_X = 0.55;

const stateColor: Record<AvatarState, string> = {
  idle: "#8eb89a",
  listening: "#ef8e70",
  processing: "#e0bd70",
  acting: "#86b5dd",
  "needs-input": "#d6ad72",
  "waiting-for-user": "#d59b68",
  "waiting-for-confirmation": "#e1a867",
  completed: "#7aca91",
  error: "#dc725e",
};

const idleTimes = [0, 2.5, 5];

function idleTrack(
  vrm: VRM,
  bone: VRMHumanBoneName,
  poses: readonly [number, number, number][],
) {
  const node = vrm.humanoid.getNormalizedBoneNode(bone);
  if (!node) return null;
  const values = poses.flatMap(([x, y, z]) =>
    node.quaternion
      .clone()
      .multiply(new Quaternion().setFromEuler(new Euler(x, y, z)))
      .toArray(),
  );
  return new QuaternionKeyframeTrack(
    `${node.name}.quaternion`,
    idleTimes,
    values,
  );
}

function createIdleClip(vrm: VRM) {
  const still: [number, number, number] = [0, 0, 0];
  const armRotationDirection = vrm.meta.metaVersion === "0" ? -1 : 1;
  const tracks = [
    idleTrack(vrm, "leftShoulder", [
      [0, 0, -0.1 * armRotationDirection],
      [0.01, 0, -0.11 * armRotationDirection],
      [0, 0, -0.1 * armRotationDirection],
    ]),
    idleTrack(vrm, "rightShoulder", [
      [0, 0, 0.1 * armRotationDirection],
      [-0.01, 0, 0.11 * armRotationDirection],
      [0, 0, 0.1 * armRotationDirection],
    ]),
    idleTrack(vrm, "leftUpperArm", [
      [0.05, 0.08, -1.13 * armRotationDirection],
      [0.07, 0.09, -1.11 * armRotationDirection],
      [0.05, 0.08, -1.13 * armRotationDirection],
    ]),
    idleTrack(vrm, "rightUpperArm", [
      [0.05, -0.08, 1.13 * armRotationDirection],
      [0.07, -0.09, 1.11 * armRotationDirection],
      [0.05, -0.08, 1.13 * armRotationDirection],
    ]),
    idleTrack(vrm, "leftLowerArm", [
      [0, 0.02, -0.22],
      [0, 0.03, -0.25],
      [0, 0.02, -0.22],
    ]),
    idleTrack(vrm, "rightLowerArm", [
      [0, -0.02, 0.22],
      [0, -0.03, 0.25],
      [0, -0.02, 0.22],
    ]),
    idleTrack(vrm, "spine", [still, [0.012, 0, 0], still]),
    idleTrack(vrm, "chest", [still, [0.018, 0.006, 0], still]),
    idleTrack(vrm, "head", [
      [0, -0.025, 0],
      [-0.008, 0.025, 0],
      [0, -0.025, 0],
    ]),
    idleTrack(vrm, "hips", [
      [0, 0, -0.012],
      [0, 0, 0.012],
      [0, 0, -0.012],
    ]),
  ].filter((track): track is QuaternionKeyframeTrack => track !== null);
  return new AnimationClip("ainad-relaxed-idle", 5, tracks);
}

function Character({ state }: { state: AvatarState }) {
  const root = useRef<Group>(null);
  const mixer = useRef<AnimationMixer | null>(null);
  const gltf = useLoader(GLTFLoader, "/models/ainad.vrm", (loader) => {
    loader.register((parser) => new VRMLoaderPlugin(parser));
  });
  const vrm = gltf.userData.vrm as VRM;

  useEffect(() => {
    VRMUtils.removeUnnecessaryVertices(vrm.scene);
    VRMUtils.combineSkeletons(vrm.scene);
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse((object) => {
      object.frustumCulled = false;
    });
    const nextMixer = new AnimationMixer(vrm.scene);
    nextMixer.clipAction(createIdleClip(vrm)).play();
    mixer.current = nextMixer;
    return () => {
      nextMixer.stopAllAction();
      mixer.current = null;
    };
  }, [vrm]);

  useFrame(({ clock }, delta) => {
    const elapsed = clock.getElapsedTime();
    mixer.current?.update(delta);
    if (root.current) {
      const speed = state === "processing" || state === "acting" ? 2.2 : 1.15;
      const lift = state === "listening" ? 0.006 : 0.003;
      root.current.position.y = -0.78 + Math.sin(elapsed * speed) * lift;
      root.current.rotation.y = Math.sin(elapsed * 0.3) * 0.018;
    }
    const blinkPhase = elapsed % 4.8;
    const blink =
      blinkPhase > 4.64 ? Math.sin(((blinkPhase - 4.64) / 0.16) * Math.PI) : 0;
    vrm.expressionManager?.setValue("blink", blink);
    vrm.expressionManager?.setValue("happy", state === "completed" ? 0.32 : 0);
    vrm.update(delta);
  });

  return (
    <group ref={root}>
      <primitive object={vrm.scene} position={[CHARACTER_X, 0, 0]} />
    </group>
  );
}

function Presence({ state }: { state: AvatarState }) {
  const ring = useRef<Group>(null);
  const color = stateColor[state];
  const speed = state === "processing" || state === "acting" ? 2.8 : 1.5;
  useFrame(({ clock }) => {
    if (!ring.current) return;
    const pulse = 1 + Math.sin(clock.getElapsedTime() * speed) * 0.08;
    ring.current.scale.setScalar(pulse);
  });
  return (
    <group
      ref={ring}
      position={[CHARACTER_X, -0.77, -0.08]}
      rotation={[-Math.PI / 2, 0, 0]}
    >
      <mesh>
        <ringGeometry args={[0.3, 0.315, 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.58} />
      </mesh>
    </group>
  );
}

export function AvatarScene({ state }: { state: AvatarState }) {
  const clearColor = useMemo(() => stateColor[state], [state]);
  return (
    <Canvas
      camera={{ position: [0, 0.68, 5.5], fov: 28, near: 0.1, far: 20 }}
      dpr={[1, 1.5]}
      gl={{ alpha: true, antialias: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => gl.setClearColor(clearColor, 0)}
    >
      <ambientLight intensity={1.5} />
      <directionalLight position={[1.5, 2.4, 2.5]} intensity={2.4} />
      <directionalLight position={[-2, 1.2, 1]} intensity={0.7} />
      <Suspense fallback={null}>
        <Character state={state} />
      </Suspense>
      <Presence state={state} />
    </Canvas>
  );
}
