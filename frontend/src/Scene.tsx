import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import type { Group, Mesh, MeshBasicMaterial } from "three";
import { tone } from "./ui";

export type Budget = "none" | "pending" | "confirmed" | "conflict";
const TONE_HEX = { coral: "#F0997B", amber: "#FAC775", teal: "#5DCAA5", lilac: "#CECBF6" };
const RING = { none: "#534AB7", pending: "#FAC775", confirmed: "#5DCAA5", conflict: "#F0997B" };

// The camera's fov is vertical, so a narrow canvas crops the orbit ring (radius 1.75) at its sides.
// Pull the camera back until 2 world units fit either side of the centre.
function Fit() {
  const { camera, size } = useThree();
  useEffect(() => {
    camera.position.z = Math.max(4.6, 2 / (Math.tan(Math.PI / 9) * (size.width / size.height)));
    camera.updateProjectionMatrix();
  }, [camera, size]);
  return null;
}

function Globe() {
  const ref = useRef<Group>(null);
  const positions = useMemo(() => {
    const count = 1400,
      out = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // Fibonacci sphere: evenly spaced dots.
      const y = 1 - (2 * (i + 0.5)) / count,
        r = Math.sqrt(1 - y * y),
        t = i * 2.39996;
      out.set([Math.cos(t) * r, y, Math.sin(t) * r], i * 3);
    }
    return out;
  }, []);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.12;
  });
  return (
    <group ref={ref} rotation={[0.35, 0, 0]}>
      <points>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        </bufferGeometry>
        <pointsMaterial color="#AFA9EC" size={0.022} transparent opacity={0.85} />
      </points>
      <mesh>
        <sphereGeometry args={[0.97, 48, 48]} />
        <meshBasicMaterial color="#26215C" transparent opacity={0.55} />
      </mesh>
    </group>
  );
}

/** One orbiting moon per destination; orbits are decorative, not geographic. */
function Moon({ label, index }: { label: string; index: number }) {
  const ref = useRef<Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * (0.22 + (index % 3) * 0.06);
  });
  const color = TONE_HEX[tone(label)];
  return (
    <group rotation={[((index % 3) - 1) * 0.4, index * 2.1, 0]}>
      <group ref={ref}>
        <mesh position={[1.4 + (index % 2) * 0.18, 0, 0]}>
          <sphereGeometry args={[0.075, 24, 24]} />
          <meshBasicMaterial color={color} />
          <Html center zIndexRange={[4, 0]} className="moon-label">
            {label}
          </Html>
        </mesh>
      </group>
    </group>
  );
}

function Orbs({ peers, budget }: { peers: { id: string; speaking: boolean }[]; budget: Budget }) {
  const ring = useRef<Group>(null),
    halo = useRef<MeshBasicMaterial>(null),
    orbs = useRef<(Mesh | null)[]>([]);
  useFrame(({ clock }, dt) => {
    if (ring.current) ring.current.rotation.z += dt * 0.08;
    if (halo.current)
      halo.current.opacity =
        budget === "conflict" ? 0.55 + Math.sin(clock.elapsedTime * 5) * 0.35 : 0.9;
    peers.forEach((peer, i) => {
      const orb = orbs.current[i];
      if (!orb) return;
      const target = peer.speaking ? 1.7 + Math.sin(clock.elapsedTime * 12) * 0.25 : 1;
      orb.scale.setScalar(orb.scale.x + (target - orb.scale.x) * Math.min(1, dt * 10));
    });
  });
  return (
    <group rotation={[1.2, 0.3, 0]}>
      <group ref={ring}>
        <mesh>
          <torusGeometry args={[1.75, budget === "none" ? 0.005 : 0.012, 8, 160]} />
          <meshBasicMaterial ref={halo} color={RING[budget]} transparent />
        </mesh>
        {peers.map((peer, i) => {
          const angle = (i / Math.max(peers.length, 1)) * Math.PI * 2;
          return (
            <mesh
              key={peer.id}
              ref={(mesh) => {
                orbs.current[i] = mesh;
              }}
              position={[Math.cos(angle) * 1.75, Math.sin(angle) * 1.75, 0]}
            >
              <sphereGeometry args={[0.07, 20, 20]} />
              <meshBasicMaterial
                color={peer.id === "samepage-ai" ? "#EEEDFE" : TONE_HEX[tone(peer.id)]}
              />
            </mesh>
          );
        })}
      </group>
    </group>
  );
}

export default function Scene({
  destinations,
  peers,
  budget,
}: {
  destinations: string[];
  peers: { id: string; speaking: boolean }[];
  budget: Budget;
}) {
  return (
    <Canvas
      dpr={[1, 1.5]}
      camera={{ position: [0, 0, 4.6], fov: 40 }}
      gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
    >
      <Fit />
      <Globe />
      {destinations.map((label, i) => (
        <Moon key={label + i} label={label} index={i} />
      ))}
      <Orbs peers={peers} budget={budget} />
    </Canvas>
  );
}
