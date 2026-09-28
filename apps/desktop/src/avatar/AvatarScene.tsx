import { Canvas, useFrame, useLoader } from "@react-three/fiber";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import { Suspense, useEffect, useMemo, useRef } from "react";
import { Group } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AvatarState } from "./state";

const stateColor: Record<AvatarState, string> = {
  idle: "#8eb89a",
  listening: "#ef8e70",
  processing: "#e0bd70",
  acting: "#86b5dd",
  "waiting-for-confirmation": "#e1a867",
  completed: "#7aca91",
  error: "#dc725e",
};

function Character({ state }: { state: AvatarState }) {
  const root = useRef<Group>(null);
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
  }, [vrm]);

  useFrame(({ clock }, delta) => {
    const elapsed = clock.getElapsedTime();
    vrm.update(delta);
    if (root.current) {
      const speed = state === "processing" || state === "acting" ? 2.2 : 1.15;
      const lift = state === "listening" ? 0.018 : 0.009;
      root.current.position.y = -0.87 + Math.sin(elapsed * speed) * lift;
      root.current.rotation.y = Math.sin(elapsed * 0.35) * 0.025;
    }
    const blinkPhase = elapsed % 4.8;
    const blink =
      blinkPhase > 4.64 ? Math.sin(((blinkPhase - 4.64) / 0.16) * Math.PI) : 0;
    vrm.expressionManager?.setValue("blink", blink);
    vrm.expressionManager?.setValue("happy", state === "completed" ? 0.32 : 0);
  });

  return (
    <group ref={root}>
      <primitive object={vrm.scene} />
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
      position={[0, -0.78, -0.08]}
      rotation={[-Math.PI / 2, 0, 0]}
    >
      <mesh>
        <ringGeometry args={[0.47, 0.5, 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.58} />
      </mesh>
    </group>
  );
}

export function AvatarScene({ state }: { state: AvatarState }) {
  const clearColor = useMemo(() => stateColor[state], [state]);
  return (
    <Canvas
      camera={{ position: [0, 0.7, 3.15], fov: 28, near: 0.1, far: 20 }}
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
