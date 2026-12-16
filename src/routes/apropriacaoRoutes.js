'use strict';
const express = require('express');
const multer = require('multer');
const service = require('../services/apropriacaoService');
const router = express.Router({ mergeParams: true });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } });
router.use(express.json({ limit: '32mb' }));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const handle = action => async (req, res, next) => {
  try { await service.authorize(req.params.id, req.user); await action(req, res); }
  catch (error) { next(service.normalizeError(error)); }
};
router.get('/', handle(async (req,res) => res.json(await service.list(req.params.id))));
router.post('/', handle(async (req,res) => res.status(201).json(await service.create(req.params.id, req.body, req.user))));
router.post('/importar', upload.single('arquivo'), handle(async (req,res) => res.status(201).json(await service.importFile(req.params.id, req.file, req.user))));
router.get('/integracoes/track', handle(async (req,res) => res.json(service.trackStatus(req.user))));
router.post('/integracoes/track/conectar', handle(async (req,res) => res.json(await service.connectTrack(req.body, req.user))));
router.delete('/integracoes/track', handle(async (req,res) => res.json(service.disconnectTrack(req.user))));
router.post('/:apropriacaoId/partes-track', handle(async (req,res) => res.json(await service.importTrack(req.params.id, req.params.apropriacaoId, req.body, req.user))));
router.get('/integracoes/metrics', handle(async (req,res) => res.json(service.metricsStatus())));
router.post('/:apropriacaoId/ponto-metrics', handle(async (req,res) => res.json(await service.importMetrics(req.params.id, req.params.apropriacaoId, req.body, req.user))));
router.get('/:apropriacaoId', handle(async (req,res) => res.json(await service.get(req.params.id, req.params.apropriacaoId))));
router.get('/:apropriacaoId/conferencias/:conferenciaId', handle(async (req,res) => res.json(await service.snapshot(req.params.id, req.params.apropriacaoId, req.params.conferenciaId))));
router.put('/:apropriacaoId', handle(async (req,res) => res.json(await service.save(req.params.id, req.params.apropriacaoId, req.body, req.user))));
router.post('/:apropriacaoId/fontes/:tipo', upload.single('arquivo'), handle(async (req,res) => res.json(await service.importDaily(req.params.id, req.params.apropriacaoId, req.params.tipo, req.file, req.body, req.user))));
router.post('/:apropriacaoId/comparacao', upload.single('arquivo'), handle(async (req,res) => res.json(await service.importComparison(req.params.id, req.params.apropriacaoId, req.file, req.body, req.user))));
router.post('/:apropriacaoId/conferir', handle(async (req,res) => res.json(await service.check(req.params.id, req.params.apropriacaoId, req.body, req.user))));
router.get('/:apropriacaoId/exportar', handle(async (req,res) => {
  const result = await service.exportFile(req.params.id, req.params.apropriacaoId);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment(`APROPRIACAO BMM ${result.numero}.xlsx`).send(result.bytes);
}));
router.get('/:apropriacaoId/gerador', handle(async (req,res) => res.json(await service.destinations(req.params.id, req.params.apropriacaoId, req.user))));
router.post('/:apropriacaoId/gerador', handle(async (req,res) => res.json(await service.sendGenerator(req.params.id, req.params.apropriacaoId, req.body, req.user))));
module.exports = router;
