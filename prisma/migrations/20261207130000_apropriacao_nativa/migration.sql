CREATE TABLE "modelos_apropriacao" (
 "id" UUID PRIMARY KEY, "contrato_id" INTEGER NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
 "nome" TEXT NOT NULL, "sha256" VARCHAR(64) NOT NULL, "arquivo" BYTEA NOT NULL, "base" JSONB NOT NULL,
 "criado_por" INTEGER, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
 CONSTRAINT "modelos_apropriacao_contrato_id_sha256_key" UNIQUE (contrato_id,sha256)
);
CREATE TABLE "apropriacoes" (
 "id" SERIAL PRIMARY KEY, "contrato_id" INTEGER NOT NULL REFERENCES contratos(id) ON DELETE CASCADE,
 "modelo_id" UUID REFERENCES modelos_apropriacao(id) ON DELETE RESTRICT, "numero" VARCHAR(6) NOT NULL,
 "revisao" INTEGER NOT NULL DEFAULT 1, "status" VARCHAR(16) NOT NULL DEFAULT 'RASCUNHO',
 "documento" JSONB NOT NULL, "criado_por" INTEGER, "atualizado_por" INTEGER,
 "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(), "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
 CONSTRAINT "apropriacoes_contrato_id_numero_key" UNIQUE (contrato_id,numero)
);
CREATE TABLE "conferencias_apropriacao" (
 "id" SERIAL PRIMARY KEY, "apropriacao_id" INTEGER NOT NULL REFERENCES apropriacoes(id) ON DELETE CASCADE,
 "revisao" INTEGER NOT NULL, "documento" JSONB NOT NULL, "resumo" JSONB NOT NULL, "usuario_id" INTEGER,
 "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
 CONSTRAINT "conferencias_apropriacao_apropriacao_id_revisao_key" UNIQUE (apropriacao_id,revisao)
);
