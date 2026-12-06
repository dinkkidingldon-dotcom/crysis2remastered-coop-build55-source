// Virit veins and crystal shards on the green zones. They sink into the ground as a field is
// mined out and grow back with it: the vertex shader reads the field texture (R zone, G virit
// left). _Shard 0: vein ridges (uv0 = distance along, lift, top); _Shard 1: crystals (uv1 = base
// point of the cluster, uv0.y = height up the shard). Meshes are built in world space.
Shader "Virit/Veins"
{
    Properties
    {
        _Color ("Colour", Color) = (0.23, 0.05, 0.3, 1)
        _Glow ("Glow", Color) = (0.62, 0.17, 1, 1)
        _FieldTex ("Field", 2D) = "black" {}
        _FogTex ("Fog of war", 2D) = "white" {}
        _MapSize ("Map size in tiles", Vector) = (64, 64, 0, 0)
        _Smooth ("Smoothness", Range(0, 1)) = 0.78
        _Shard ("Shard mode", Float) = 0
    }
    SubShader
    {
        Tags { "RenderType" = "Opaque" }
        LOD 200

        CGPROGRAM
        #pragma surface surf Standard fullforwardshadows vertex:vert addshadow
        #pragma target 3.0

        sampler2D _FieldTex;
        sampler2D _FogTex;
        fixed4 _Color;
        fixed4 _Glow;
        float4 _MapSize;
        half _Smooth;
        float _Shard;

        struct Input
        {
            float3 worldPos;
            float4 aux;
        };

        float viritAmt(float2 xz)
        {
            float4 f = tex2Dlod(_FieldTex, float4(xz / _MapSize.xy, 0, 0));
            return saturate(f.g / max(f.r, 0.02)) * step(0.02, f.r);
        }

        void vert(inout appdata_full v, out Input o)
        {
            UNITY_INITIALIZE_OUTPUT(Input, o);
            if (_Shard < 0.5)
            {
                float vk = smoothstep(0.0, 0.5, viritAmt(v.vertex.xz));
                v.vertex.y -= v.texcoord.y * (1.0 - vk) + (1.0 - vk) * 0.03;
                v.vertex.y += v.texcoord.y * vk * 0.12 * sin(_Time.y * 1.6 + v.texcoord.x * 1.3);
                v.normal = normalize(float3(v.normal.x * vk, v.normal.y, v.normal.z * vk));
                o.aux = float4(v.texcoord.x, v.texcoord.y, v.texcoord.z, vk);
            }
            else
            {
                float3 b = v.texcoord1.xyz;
                float sa = viritAmt(b.xz);
                v.vertex.xyz = b + (v.vertex.xyz - b) * smoothstep(0.02, 0.45, sa);
                o.aux = float4(b.x * 3.1 + b.z * 1.7, v.texcoord.y, 0, sa);
            }
        }

        void surf(Input IN, inout SurfaceOutputStandard o)
        {
            fixed fog = tex2D(_FogTex, IN.worldPos.xz / _MapSize.xy).r;
            float amt = IN.aux.w;
            if (_Shard < 0.5)
            {
                float pulse = 0.5 + 0.5 * sin(_Time.y * 2.3 - IN.aux.x * 2.1);
                float top = pow(saturate(IN.aux.z), 1.6);
                o.Albedo = lerp(_Color.rgb, float3(0.16, 0.13, 0.1), 1.0 - amt) * fog;
                o.Emission = _Glow.rgb * (0.15 + 0.85 * top) * (0.35 + 0.65 * pulse) * amt * 0.9 * fog;
            }
            else
            {
                o.Albedo = _Color.rgb * fog;
                o.Emission = _Glow.rgb * (0.3 + 0.7 * IN.aux.y) * (0.55 + 0.45 * sin(_Time.y * 1.9 + IN.aux.x)) * amt * 1.1 * fog;
            }
            o.Metallic = 0.08;
            o.Smoothness = _Smooth;
        }
        ENDCG
    }
    FallBack "Diffuse"
}
